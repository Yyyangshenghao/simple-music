import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { backgroundHoldLeft } from '../../lib/background-hold'
import styles from './LiquidEther.module.css';

/** 最后一次滚轮后这段时间内的鼠标移动视为跟随内容，不驱动流体。 */
const WHEEL_QUIET_MS = 400;
const SCROLL_QUIET_MS = 150
/** 定时器比显示帧粗，提前这么多毫秒醒来再对齐到显示帧。 */
const FRAME_ALIGN_MS = 5
const RESIZE_SETTLE_MS = 120
const MAX_OUTPUT_PIXELS = 1280 * 720;
const MAX_SIMULATION_BASE_PIXELS = 1600 * 900

function makePaletteTexture(stops: string[]): THREE.DataTexture {
  let arr: string[];
  if (Array.isArray(stops) && stops.length > 0) {
    if (stops.length === 1) {
      arr = [stops[0], stops[0]];
    } else {
      arr = stops;
    }
  } else {
    arr = ['#ffffff', '#ffffff'];
  }
  const w = arr.length;
  const data = new Uint8Array(w * 4);
  for (let i = 0; i < w; i++) {
    const c = new THREE.Color(arr[i]);
    data[i * 4 + 0] = Math.round(c.r * 255);
    data[i * 4 + 1] = Math.round(c.g * 255);
    data[i * 4 + 2] = Math.round(c.b * 255);
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, w, 1, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

interface LiquidEtherProps {
  mouseForce?: number;
  cursorSize?: number;
  isViscous?: boolean;
  viscous?: number;
  iterationsViscous?: number;
  iterationsPoisson?: number;
  dt?: number;
  BFECC?: boolean;
  resolution?: number;
  isBounce?: boolean;
  colors?: string[];
  style?: React.CSSProperties;
  className?: string;
  autoDemo?: boolean;
  /** 仅控制鼠标/触摸跟随，关闭后仍保留自动漂流。 */
  pointerInteraction?: boolean;
  autoSpeed?: number;
  autoIntensity?: number;
  takeoverDuration?: number;
  autoResumeDelay?: number;
  autoRampDuration?: number;
  /** 帧率上限(0=不限,跟随显示器刷新率)。氛围背景 30fps 足够,可大幅降低 GPU 占用。 */
  fpsCap?: number;
  /**
   * 交互提帧:鼠标/触摸交互后的短窗口内改用该帧率上限(0=不限)。
   * 流体跟手拖尾对帧率极敏感,低帧钳制下划过会明显卡顿;静置超时后回落 fpsCap 省电。
   * 不传则始终使用 fpsCap。
   */
  interactFpsCap?: number;
  /** 交互提帧的持续窗口(ms),每次交互事件都会刷新计时。 */
  interactBoostMs?: number;
  /**
   * 窗口失焦时暂停渲染。关闭后切到其他窗口仍继续跑(背景在副屏可见时有用);
   * 最小化或页面隐藏始终暂停。
   */
  pauseOnBlur?: boolean;
  /**
   * 被详情页封面等完全遮住时暂停渲染，但保留模拟状态与 WebGL 上下文。
   * 直接卸载会让返回时重建整个流体模拟，既慢又会闪一帧底色。
   */
  paused?: boolean;
  /** 高像素视口滚动时暂留当前画面，给内容滚动让出 GPU。 */
  pauseWhileScrolling?: boolean
}

export default function LiquidEther({
  mouseForce = 20,
  cursorSize = 100,
  isViscous = false,
  viscous = 30,
  iterationsViscous = 32,
  iterationsPoisson = 32,
  dt = 0.014,
  BFECC = true,
  resolution = 0.5,
  isBounce = false,
  colors = ['#5227FF', '#FF9FFC', '#B497CF'],
  style = {},
  className = '',
  autoDemo = true,
  pointerInteraction = true,
  autoSpeed = 0.5,
  autoIntensity = 2.2,
  takeoverDuration = 0.25,
  autoResumeDelay = 1000,
  autoRampDuration = 0.6,
  fpsCap = 0,
  interactFpsCap,
  interactBoostMs = 2000,
  pauseOnBlur = true,
  paused = false,
  pauseWhileScrolling = false,
}: LiquidEtherProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const webglRef = useRef<any>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const rafRef = useRef<number | null>(null);
  const wakeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const intersectionObserverRef = useRef<IntersectionObserver | null>(null);
  const isVisibleRef = useRef(true);
  const lastScrollRef = useRef(-Infinity)
  const isScrolling = (now: number) => now - lastScrollRef.current < SCROLL_QUIET_MS
  const colorsRef = useRef<string[]>(colors);
  // 热更新路径:play/pause 切换帧率上限时不重建整个模拟,渲染循环每帧从 ref 读取
  const fpsCapRef = useRef(fpsCap);
  fpsCapRef.current = fpsCap;
  const interactFpsCapRef = useRef(interactFpsCap);
  interactFpsCapRef.current = interactFpsCap;
  const interactBoostMsRef = useRef(interactBoostMs);
  interactBoostMsRef.current = interactBoostMs;
  // 同样走热更新:切换失焦暂停不能重建流体模拟与 WebGL 上下文
  const pauseOnBlurRef = useRef(pauseOnBlur);
  pauseOnBlurRef.current = pauseOnBlur;
  // 遮挡暂停同样热更新：启动条件都从这里读，避免焦点/可见性事件把已遮挡的流体又拉起来
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    if (!mountRef.current) return;

    const paletteTex = makePaletteTexture(colorsRef.current);
    const bgVec4 = new THREE.Vector4(0, 0, 0, 0); // always transparent

    class CommonClass {
      width = 0;
      height = 0;
      aspect = 1;
      isMobile = false;
      breakpoint = 768;
      fboWidth: number | null = null;
      fboHeight: number | null = null;
      time = 0;
      delta = 0;
      container: HTMLElement | null = null;
      renderer: THREE.WebGLRenderer | null = null;
      clock: THREE.Clock | null = null;

      init(container: HTMLElement) {
        this.container = container;
        // 全屏四边形不存在几何边缘,MSAA 无收益,关掉省显存带宽
        this.renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true });
        this.renderer.autoClear = false;
        this.renderer.setClearColor(new THREE.Color(0x000000), 0);
        this.resize();
        this.renderer.domElement.style.width = '100%';
        this.renderer.domElement.style.height = '100%';
        this.renderer.domElement.style.display = 'block';
        this.clock = new THREE.Clock();
        this.clock.start();
      }
      resize() {
        if (!this.container) return;
        const rect = this.container.getBoundingClientRect();
        this.width = Math.max(1, Math.floor(rect.width));
        this.height = Math.max(1, Math.floor(rect.height));
        this.aspect = this.width / this.height;
        if (this.renderer) {
          // 渐变画布由 CSS 铺满窗口，指针继续使用容器尺寸。
          const scale = Math.min(1, Math.sqrt(MAX_OUTPUT_PIXELS / (this.width * this.height)));
          const width = Math.max(1, Math.floor(this.width * scale));
          const height = Math.max(1, Math.floor(this.height * scale));
          const canvas = this.renderer.domElement;
          if (canvas.width !== width || canvas.height !== height) this.renderer.setSize(width, height, false);
        }
      }
      update() {
        if (!this.clock) return;
        this.delta = this.clock.getDelta();
        this.time += this.delta;
      }
    }
    const Common = new CommonClass();

    class MouseClass {
      mouseMoved = false;
      coords = new THREE.Vector2();
      coords_old = new THREE.Vector2();
      diff = new THREE.Vector2();
      timer: number | null = null;
      container: HTMLElement | null = null;
      docTarget: Document | null = null;
      listenerTarget: Window | null = null;
      isHoverInside = false;
      hasUserControl = false;
      isAutoActive = false;
      autoIntensity = 2.0;
      takeoverActive = false;
      takeoverStartTime = 0;
      takeoverDuration = 0.25;
      takeoverFrom = new THREE.Vector2();
      takeoverTo = new THREE.Vector2();
      onInteract: (() => void) | null = null;
      pointerInteraction = false;
      /** 最近一次滚轮时间：滚动中光标多是跟随内容移动，不算作与背景交互。 */
      lastWheel = -Infinity;

      init(container: HTMLElement) {
        this.container = container;
        this.docTarget = container.ownerDocument || null;
        const defaultView =
          (this.docTarget && this.docTarget.defaultView) || (typeof window !== 'undefined' ? window : null);
        if (!defaultView) return;
        this.listenerTarget = defaultView as Window;
      }
      setPointerInteraction(enabled: boolean) {
        if (this.pointerInteraction === enabled) return;
        this.pointerInteraction = enabled;
        if (enabled) {
          this.listenerTarget?.addEventListener('mousemove', this._onMouseMove);
          this.listenerTarget?.addEventListener('wheel', this._onWheel, { passive: true });
          this.listenerTarget?.addEventListener('touchstart', this._onTouchStart, { passive: true });
          this.listenerTarget?.addEventListener('touchmove', this._onTouchMove, { passive: true });
          this.listenerTarget?.addEventListener('touchend', this._onTouchEnd);
          this.docTarget?.addEventListener('mouseleave', this._onDocumentLeave);
        } else {
          this.listenerTarget?.removeEventListener('mousemove', this._onMouseMove);
          this.listenerTarget?.removeEventListener('wheel', this._onWheel);
          this.listenerTarget?.removeEventListener('touchstart', this._onTouchStart);
          this.listenerTarget?.removeEventListener('touchmove', this._onTouchMove);
          this.listenerTarget?.removeEventListener('touchend', this._onTouchEnd);
          this.docTarget?.removeEventListener('mouseleave', this._onDocumentLeave);
          if (this.timer !== null) window.clearTimeout(this.timer);
          this.timer = null;
          this.mouseMoved = false;
          this.isHoverInside = false;
          this.hasUserControl = false;
          this.takeoverActive = false;
          this.coords_old.copy(this.coords);
          this.diff.set(0, 0);
        }
      }
      dispose() {
        this.setPointerInteraction(false);
        this.listenerTarget = null;
        this.docTarget = null;
        this.container = null;
      }
      isPointInside(clientX: number, clientY: number) {
        if (!this.container) return false;
        const rect = this.container.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false;
        return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
      }
      updateHoverState(clientX: number, clientY: number) {
        this.isHoverInside = this.isPointInside(clientX, clientY);
        return this.isHoverInside;
      }
      setCoords(x: number, y: number) {
        if (!this.container) return;
        if (this.timer) window.clearTimeout(this.timer);
        const rect = this.container.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        const nx = (x - rect.left) / rect.width;
        const ny = (y - rect.top) / rect.height;
        this.coords.set(nx * 2 - 1, -(ny * 2 - 1));
        this.mouseMoved = true;
        this.timer = window.setTimeout(() => {
          this.mouseMoved = false;
        }, 100);
      }
      setNormalized(nx: number, ny: number) {
        this.coords.set(nx, ny);
        this.mouseMoved = true;
      }
      _onWheel = () => {
        this.lastWheel = performance.now();
      };
      _onMouseMove = (event: MouseEvent) => {
        if (!this.pointerInteraction) return;
        // 滚轮期间跳过：不提帧、不注入跟手力，也不逐事件读取容器布局。
        const now = performance.now()
        if (now - this.lastWheel < WHEEL_QUIET_MS || isScrolling(now)) return
        if (!this.updateHoverState(event.clientX, event.clientY)) return;
        if (this.onInteract) this.onInteract();
        if (this.isAutoActive && !this.hasUserControl && !this.takeoverActive) {
          if (!this.container) return;
          const rect = this.container.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return;
          const nx = (event.clientX - rect.left) / rect.width;
          const ny = (event.clientY - rect.top) / rect.height;
          this.takeoverFrom.copy(this.coords);
          this.takeoverTo.set(nx * 2 - 1, -(ny * 2 - 1));
          this.takeoverStartTime = performance.now();
          this.takeoverActive = true;
          this.hasUserControl = true;
          this.isAutoActive = false;
          return;
        }
        this.setCoords(event.clientX, event.clientY);
        this.hasUserControl = true;
      };
      _onTouchStart = (event: TouchEvent) => {
        if (!this.pointerInteraction || isScrolling(performance.now())) return
        if (event.touches.length !== 1) return;
        const t = event.touches[0];
        if (!this.updateHoverState(t.clientX, t.clientY)) return;
        if (this.onInteract) this.onInteract();
        this.setCoords(t.clientX, t.clientY);
        this.hasUserControl = true;
      };
      _onTouchMove = (event: TouchEvent) => {
        if (!this.pointerInteraction || isScrolling(performance.now())) return
        if (event.touches.length !== 1) return;
        const t = event.touches[0];
        if (!this.updateHoverState(t.clientX, t.clientY)) return;
        if (this.onInteract) this.onInteract();
        this.setCoords(t.clientX, t.clientY);
      };
      _onTouchEnd = () => {
        this.isHoverInside = false;
      };
      _onDocumentLeave = () => {
        this.isHoverInside = false;
      };
      update() {
        if (this.takeoverActive) {
          const t = (performance.now() - this.takeoverStartTime) / (this.takeoverDuration * 1000);
          if (t >= 1) {
            this.takeoverActive = false;
            this.coords.copy(this.takeoverTo);
            this.coords_old.copy(this.coords);
            this.diff.set(0, 0);
          } else {
            const k = t * t * (3 - 2 * t);
            this.coords.copy(this.takeoverFrom).lerp(this.takeoverTo, k);
          }
        }
        this.diff.subVectors(this.coords, this.coords_old);
        this.coords_old.copy(this.coords);
        if (this.coords_old.x === 0 && this.coords_old.y === 0) this.diff.set(0, 0);
        if (this.isAutoActive && !this.takeoverActive) this.diff.multiplyScalar(this.autoIntensity);
      }
    }
    const Mouse = new MouseClass();

    class AutoDriver {
      mouse: MouseClass;
      manager: WebGLManager;
      enabled: boolean;
      speed: number;
      resumeDelay: number;
      rampDurationMs: number;
      active = false;
      current = new THREE.Vector2(0, 0);
      target = new THREE.Vector2();
      lastTime = performance.now();
      activationTime = 0;
      margin = 0.2;
      _tmpDir = new THREE.Vector2();

      constructor(mouse: MouseClass, manager: WebGLManager, opts: {
        enabled: boolean;
        speed: number;
        resumeDelay?: number;
        rampDuration?: number;
      }) {
        this.mouse = mouse;
        this.manager = manager;
        this.enabled = opts.enabled;
        this.speed = opts.speed;
        this.resumeDelay = opts.resumeDelay || 3000;
        this.rampDurationMs = (opts.rampDuration || 0) * 1000;
        this.pickNewTarget();
      }
      pickNewTarget() {
        const r = Math.random;
        this.target.set((r() * 2 - 1) * (1 - this.margin), (r() * 2 - 1) * (1 - this.margin));
      }
      forceStop() {
        this.active = false;
        this.mouse.isAutoActive = false;
      }
      update() {
        if (!this.enabled) return;
        const now = performance.now();
        const idle = now - this.manager.lastUserInteraction;
        if (idle < this.resumeDelay) {
          if (this.active) this.forceStop();
          return;
        }
        if (this.mouse.isHoverInside) {
          if (this.active) this.forceStop();
          return;
        }
        if (!this.active) {
          this.active = true;
          this.current.copy(this.mouse.coords);
          this.lastTime = now;
          this.activationTime = now;
        }
        if (!this.active) return;
        this.mouse.isAutoActive = true;
        let dtSec = (now - this.lastTime) / 1000;
        this.lastTime = now;
        if (dtSec > 0.2) dtSec = 0.016;
        const dir = this._tmpDir.subVectors(this.target, this.current);
        const dist = dir.length();
        if (dist < 0.01) {
          this.pickNewTarget();
          return;
        }
        dir.normalize();
        let ramp = 1;
        if (this.rampDurationMs > 0) {
          const t = Math.min(1, (now - this.activationTime) / this.rampDurationMs);
          ramp = t * t * (3 - 2 * t);
        }
        const step = this.speed * dtSec * ramp;
        const move = Math.min(step, dist);
        this.current.addScaledVector(dir, move);
        this.mouse.setNormalized(this.current.x, this.current.y);
      }
    }

    const face_vert = `
  attribute vec3 position;
  uniform vec2 px;
  uniform vec2 boundarySpace;
  varying vec2 uv;
  precision highp float;
  void main(){
  vec3 pos = position;
  vec2 scale = 1.0 - boundarySpace * 2.0;
  pos.xy = pos.xy * scale;
  uv = vec2(0.5)+(pos.xy)*0.5;
  gl_Position = vec4(pos, 1.0);
}
`;
    const line_vert = `
  attribute vec3 position;
  uniform vec2 px;
  precision highp float;
  varying vec2 uv;
  void main(){
  vec3 pos = position;
  uv = 0.5 + pos.xy * 0.5;
  vec2 n = sign(pos.xy);
  pos.xy = abs(pos.xy) - px * 1.0;
  pos.xy *= n;
  gl_Position = vec4(pos, 1.0);
}
`;
    const mouse_vert = `
    precision highp float;
    attribute vec3 position;
    attribute vec2 uv;
    uniform vec2 center;
    uniform vec2 scale;
    uniform vec2 px;
    varying vec2 vUv;
    void main(){
    vec2 pos = position.xy * scale * 2.0 * px + center;
    vUv = uv;
    gl_Position = vec4(pos, 0.0, 1.0);
}
`;
    const advection_frag = `
    precision highp float;
    uniform sampler2D velocity;
    uniform float dt;
    uniform bool isBFECC;
    uniform vec2 fboSize;
    uniform vec2 px;
    varying vec2 uv;
    void main(){
    vec2 ratio = max(fboSize.x, fboSize.y) / fboSize;
    if(isBFECC == false){
        vec2 vel = texture2D(velocity, uv).xy;
        vec2 uv2 = uv - vel * dt * ratio;
        vec2 newVel = texture2D(velocity, uv2).xy;
        gl_FragColor = vec4(newVel, 0.0, 0.0);
    } else {
        vec2 spot_new = uv;
        vec2 vel_old = texture2D(velocity, uv).xy;
        vec2 spot_old = spot_new - vel_old * dt * ratio;
        vec2 vel_new1 = texture2D(velocity, spot_old).xy;
        vec2 spot_new2 = spot_old + vel_new1 * dt * ratio;
        vec2 error = spot_new2 - spot_new;
        vec2 spot_new3 = spot_new - error / 2.0;
        vec2 vel_2 = texture2D(velocity, spot_new3).xy;
        vec2 spot_old2 = spot_new3 - vel_2 * dt * ratio;
        vec2 newVel2 = texture2D(velocity, spot_old2).xy;
        gl_FragColor = vec4(newVel2, 0.0, 0.0);
    }
}
`;
    const color_frag = `
    precision highp float;
    uniform sampler2D velocity;
    uniform sampler2D palette;
    uniform vec4 bgColor;
    varying vec2 uv;
    void main(){
    vec2 vel = texture2D(velocity, uv).xy;
    float lenv = clamp(length(vel), 0.0, 1.0);
    vec3 c = texture2D(palette, vec2(lenv, 0.5)).rgb;
    vec3 outRGB = mix(bgColor.rgb, c, lenv);
    float outA = mix(bgColor.a, 1.0, lenv);
    gl_FragColor = vec4(outRGB, outA);
}
`;
    const divergence_frag = `
    precision highp float;
    uniform sampler2D velocity;
    uniform float dt;
    uniform vec2 px;
    varying vec2 uv;
    void main(){
    float x0 = texture2D(velocity, uv-vec2(px.x, 0.0)).x;
    float x1 = texture2D(velocity, uv+vec2(px.x, 0.0)).x;
    float y0 = texture2D(velocity, uv-vec2(0.0, px.y)).y;
    float y1 = texture2D(velocity, uv+vec2(0.0, px.y)).y;
    float divergence = (x1 - x0 + y1 - y0) / 2.0;
    gl_FragColor = vec4(divergence / dt);
}
`;
    const externalForce_frag = `
    precision highp float;
    uniform vec2 force;
    uniform vec2 center;
    uniform vec2 scale;
    uniform vec2 px;
    varying vec2 vUv;
    void main(){
    vec2 circle = (vUv - 0.5) * 2.0;
    float d = 1.0 - min(length(circle), 1.0);
    d *= d;
    gl_FragColor = vec4(force * d, 0.0, 1.0);
}
`;
    const poisson_frag = `
    precision highp float;
    uniform sampler2D pressure;
    uniform sampler2D divergence;
    uniform vec2 px;
    varying vec2 uv;
    void main(){
    float p0 = texture2D(pressure, uv + vec2(px.x * 2.0, 0.0)).r;
    float p1 = texture2D(pressure, uv - vec2(px.x * 2.0, 0.0)).r;
    float p2 = texture2D(pressure, uv + vec2(0.0, px.y * 2.0)).r;
    float p3 = texture2D(pressure, uv - vec2(0.0, px.y * 2.0)).r;
    float div = texture2D(divergence, uv).r;
    float newP = (p0 + p1 + p2 + p3) / 4.0 - div;
    gl_FragColor = vec4(newP);
}
`;
    const pressure_frag = `
    precision highp float;
    uniform sampler2D pressure;
    uniform sampler2D velocity;
    uniform vec2 px;
    uniform float dt;
    varying vec2 uv;
    void main(){
    float step = 1.0;
    float p0 = texture2D(pressure, uv + vec2(px.x * step, 0.0)).r;
    float p1 = texture2D(pressure, uv - vec2(px.x * step, 0.0)).r;
    float p2 = texture2D(pressure, uv + vec2(0.0, px.y * step)).r;
    float p3 = texture2D(pressure, uv - vec2(0.0, px.y * step)).r;
    vec2 v = texture2D(velocity, uv).xy;
    vec2 gradP = vec2(p0 - p1, p2 - p3) * 0.5;
    v = v - gradP * dt;
    gl_FragColor = vec4(v, 0.0, 1.0);
}
`;
    const viscous_frag = `
    precision highp float;
    uniform sampler2D velocity;
    uniform sampler2D velocity_new;
    uniform float v;
    uniform vec2 px;
    uniform float dt;
    varying vec2 uv;
    void main(){
    vec2 old = texture2D(velocity, uv).xy;
    vec2 new0 = texture2D(velocity_new, uv + vec2(px.x * 2.0, 0.0)).xy;
    vec2 new1 = texture2D(velocity_new, uv - vec2(px.x * 2.0, 0.0)).xy;
    vec2 new2 = texture2D(velocity_new, uv + vec2(0.0, px.y * 2.0)).xy;
    vec2 new3 = texture2D(velocity_new, uv - vec2(0.0, px.y * 2.0)).xy;
    vec2 newv = 4.0 * old + v * dt * (new0 + new1 + new2 + new3);
    newv /= 4.0 * (1.0 + v * dt);
    gl_FragColor = vec4(newv, 0.0, 0.0);
}
`;

    class ShaderPass {
      props: Record<string, unknown>;
      uniforms: Record<string, { value: unknown }> | undefined;
      scene: THREE.Scene | null = null;
      camera: THREE.Camera | null = null;
      material: THREE.RawShaderMaterial | null = null;
      geometry: THREE.PlaneGeometry | null = null;
      plane: THREE.Mesh | null = null;

      constructor(props: Record<string, unknown>) {
        this.props = props || {};
        this.uniforms = (this.props.material as { uniforms?: Record<string, { value: unknown }> })?.uniforms;
      }
      init(..._args: unknown[]) {
        this.scene = new THREE.Scene();
        this.camera = new THREE.Camera();
        if (this.uniforms) {
          this.material = new THREE.RawShaderMaterial(this.props.material as THREE.ShaderMaterialParameters);
          this.geometry = new THREE.PlaneGeometry(2.0, 2.0);
          this.plane = new THREE.Mesh(this.geometry, this.material);
          this.scene.add(this.plane);
        }
      }
      update(..._args: unknown[]) {
        if (!Common.renderer) return;
        Common.renderer.setRenderTarget((this.props.output as THREE.WebGLRenderTarget) || null);
        if (this.scene && this.camera) {
          Common.renderer.render(this.scene, this.camera);
        }
        Common.renderer.setRenderTarget(null);
      }
    }

    class Advection extends ShaderPass {
      line: THREE.LineSegments | null = null;

      constructor(simProps: {
        cellScale: THREE.Vector2;
        fboSize: THREE.Vector2;
        dt: number;
        src: THREE.WebGLRenderTarget;
        dst: THREE.WebGLRenderTarget;
      }) {
        super({
          material: {
            vertexShader: face_vert,
            fragmentShader: advection_frag,
            uniforms: {
              boundarySpace: { value: simProps.cellScale },
              px: { value: simProps.cellScale },
              fboSize: { value: simProps.fboSize },
              velocity: { value: simProps.src.texture },
              dt: { value: simProps.dt },
              isBFECC: { value: true }
            }
          },
          output: simProps.dst
        });
        this.uniforms = (this.props.material as { uniforms: Record<string, { value: unknown }> }).uniforms;
        this.init();
      }
      init() {
        super.init();
        this.createBoundary();
      }
      createBoundary() {
        const boundaryG = new THREE.BufferGeometry();
        const vertices_boundary = new Float32Array([
          -1, -1, 0, -1, 1, 0, -1, 1, 0, 1, 1, 0, 1, 1, 0, 1, -1, 0, 1, -1, 0, -1, -1, 0
        ]);
        boundaryG.setAttribute('position', new THREE.BufferAttribute(vertices_boundary, 3));
        const boundaryM = new THREE.RawShaderMaterial({
          vertexShader: line_vert,
          fragmentShader: advection_frag,
          uniforms: this.uniforms
        });
        this.line = new THREE.LineSegments(boundaryG, boundaryM);
        this.scene!.add(this.line);
      }
      update({ dt, isBounce, BFECC }: { dt: number; isBounce: boolean; BFECC: boolean }) {
        this.uniforms!.dt.value = dt;
        if (this.line) this.line.visible = isBounce;
        this.uniforms!.isBFECC.value = BFECC;
        super.update();
      }
    }

    class ExternalForce extends ShaderPass {
      mouse: THREE.Mesh | null = null;

      constructor(simProps: {
        cellScale: THREE.Vector2;
        cursor_size: number;
        dst: THREE.WebGLRenderTarget;
      }) {
        super({ output: simProps.dst });
        this.init(simProps);
      }
      init(simProps: {
        cellScale: THREE.Vector2;
        cursor_size: number;
        dst: THREE.WebGLRenderTarget;
      }) {
        super.init();
        const mouseG = new THREE.PlaneGeometry(1, 1);
        const mouseM = new THREE.RawShaderMaterial({
          vertexShader: mouse_vert,
          fragmentShader: externalForce_frag,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          uniforms: {
            px: { value: simProps.cellScale },
            force: { value: new THREE.Vector2(0.0, 0.0) },
            center: { value: new THREE.Vector2(0.0, 0.0) },
            scale: { value: new THREE.Vector2(simProps.cursor_size, simProps.cursor_size) }
          }
        });
        this.mouse = new THREE.Mesh(mouseG, mouseM);
        this.scene!.add(this.mouse);
      }
      update(props: {
        cursor_size: number;
        mouse_force: number;
        cellScale: THREE.Vector2;
      }) {
        if (!this.mouse) return;
        const forceX = (Mouse.diff.x / 2) * props.mouse_force;
        const forceY = (Mouse.diff.y / 2) * props.mouse_force;
        const cursorSizeX = props.cursor_size * props.cellScale.x;
        const cursorSizeY = props.cursor_size * props.cellScale.y;
        const centerX = Math.min(
          Math.max(Mouse.coords.x, -1 + cursorSizeX + props.cellScale.x * 2),
          1 - cursorSizeX - props.cellScale.x * 2
        );
        const centerY = Math.min(
          Math.max(Mouse.coords.y, -1 + cursorSizeY + props.cellScale.y * 2),
          1 - cursorSizeY - props.cellScale.y * 2
        );
        const uniforms = (this.mouse.material as THREE.RawShaderMaterial).uniforms;
        uniforms.force.value.set(forceX, forceY);
        uniforms.center.value.set(centerX, centerY);
        uniforms.scale.value.set(props.cursor_size, props.cursor_size);
        super.update();
      }
    }

    class Viscous extends ShaderPass {
      constructor(simProps: {
        cellScale: THREE.Vector2;
        boundarySpace: THREE.Vector2;
        viscous: number;
        src: THREE.WebGLRenderTarget;
        dst: THREE.WebGLRenderTarget;
        dst_: THREE.WebGLRenderTarget;
        dt: number;
      }) {
        super({
          material: {
            vertexShader: face_vert,
            fragmentShader: viscous_frag,
            uniforms: {
              boundarySpace: { value: simProps.boundarySpace },
              velocity: { value: simProps.src.texture },
              velocity_new: { value: simProps.dst_.texture },
              v: { value: simProps.viscous },
              px: { value: simProps.cellScale },
              dt: { value: simProps.dt }
            }
          },
          output: simProps.dst,
          output0: simProps.dst_,
          output1: simProps.dst
        });
        this.init();
      }
      update({ viscous, iterations, dt }: { viscous: number; iterations: number; dt: number }) {
        let fbo_in: THREE.WebGLRenderTarget;
        let fbo_out: THREE.WebGLRenderTarget;
        this.uniforms!.v.value = viscous;
        for (let i = 0; i < iterations; i++) {
          if (i % 2 === 0) {
            fbo_in = this.props.output0 as THREE.WebGLRenderTarget;
            fbo_out = this.props.output1 as THREE.WebGLRenderTarget;
          } else {
            fbo_in = this.props.output1 as THREE.WebGLRenderTarget;
            fbo_out = this.props.output0 as THREE.WebGLRenderTarget;
          }
          this.uniforms!.velocity_new.value = fbo_in.texture;
          this.props.output = fbo_out;
          this.uniforms!.dt.value = dt;
          super.update();
        }
        return fbo_out!;
      }
    }

    class Divergence extends ShaderPass {
      constructor(simProps: {
        cellScale: THREE.Vector2;
        boundarySpace: THREE.Vector2;
        src: THREE.WebGLRenderTarget;
        dst: THREE.WebGLRenderTarget;
        dt: number;
      }) {
        super({
          material: {
            vertexShader: face_vert,
            fragmentShader: divergence_frag,
            uniforms: {
              boundarySpace: { value: simProps.boundarySpace },
              velocity: { value: simProps.src.texture },
              px: { value: simProps.cellScale },
              dt: { value: simProps.dt }
            }
          },
          output: simProps.dst
        });
        this.init();
      }
      update({ vel }: { vel: THREE.WebGLRenderTarget }) {
        this.uniforms!.velocity.value = vel.texture;
        super.update();
      }
    }

    class Poisson extends ShaderPass {
      constructor(simProps: {
        cellScale: THREE.Vector2;
        boundarySpace: THREE.Vector2;
        src: THREE.WebGLRenderTarget;
        dst: THREE.WebGLRenderTarget;
        dst_: THREE.WebGLRenderTarget;
      }) {
        super({
          material: {
            vertexShader: face_vert,
            fragmentShader: poisson_frag,
            uniforms: {
              boundarySpace: { value: simProps.boundarySpace },
              pressure: { value: simProps.dst_.texture },
              divergence: { value: simProps.src.texture },
              px: { value: simProps.cellScale }
            }
          },
          output: simProps.dst,
          output0: simProps.dst_,
          output1: simProps.dst
        });
        this.init();
      }
      update({ iterations }: { iterations: number }) {
        let p_in: THREE.WebGLRenderTarget;
        let p_out: THREE.WebGLRenderTarget;
        for (let i = 0; i < iterations; i++) {
          if (i % 2 === 0) {
            p_in = this.props.output0 as THREE.WebGLRenderTarget;
            p_out = this.props.output1 as THREE.WebGLRenderTarget;
          } else {
            p_in = this.props.output1 as THREE.WebGLRenderTarget;
            p_out = this.props.output0 as THREE.WebGLRenderTarget;
          }
          this.uniforms!.pressure.value = p_in.texture;
          this.props.output = p_out;
          super.update();
        }
        return p_out!;
      }
    }

    class Pressure extends ShaderPass {
      constructor(simProps: {
        cellScale: THREE.Vector2;
        boundarySpace: THREE.Vector2;
        src_p: THREE.WebGLRenderTarget;
        src_v: THREE.WebGLRenderTarget;
        dst: THREE.WebGLRenderTarget;
        dt: number;
      }) {
        super({
          material: {
            vertexShader: face_vert,
            fragmentShader: pressure_frag,
            uniforms: {
              boundarySpace: { value: simProps.boundarySpace },
              pressure: { value: simProps.src_p.texture },
              velocity: { value: simProps.src_v.texture },
              px: { value: simProps.cellScale },
              dt: { value: simProps.dt }
            }
          },
          output: simProps.dst
        });
        this.init();
      }
      update({ vel, pressure }: { vel: THREE.WebGLRenderTarget; pressure: THREE.WebGLRenderTarget }) {
        this.uniforms!.velocity.value = vel.texture;
        this.uniforms!.pressure.value = pressure.texture;
        super.update();
      }
    }

    class Simulation {
      options: {
        iterations_poisson: number;
        iterations_viscous: number;
        mouse_force: number;
        resolution: number;
        cursor_size: number;
        viscous: number;
        isBounce: boolean;
        dt: number;
        isViscous: boolean;
        BFECC: boolean;
      };
      fbos: Record<string, THREE.WebGLRenderTarget | null> = {
        vel_0: null,
        vel_1: null,
        vel_viscous0: null,
        vel_viscous1: null,
        div: null,
        pressure_0: null,
        pressure_1: null
      };
      fboSize = new THREE.Vector2();
      cellScale = new THREE.Vector2();
      simulationScale = 1
      boundarySpace = new THREE.Vector2();
      advection!: Advection;
      externalForce!: ExternalForce;
      viscousPass!: Viscous;
      divergence!: Divergence;
      poisson!: Poisson;
      pressure!: Pressure;

      constructor(options: Partial<Simulation['options']>) {
        this.options = {
          iterations_poisson: 32,
          iterations_viscous: 32,
          mouse_force: 20,
          resolution: 0.5,
          cursor_size: 100,
          viscous: 30,
          isBounce: false,
          dt: 0.014,
          isViscous: false,
          BFECC: true,
          ...options
        };
        this.init();
      }
      init() {
        this.calcSize();
        this.createAllFBO();
        this.createShaderPass();
      }
      getFloatType() {
        const isIOS = /(iPad|iPhone|iPod)/i.test(navigator.userAgent);
        return isIOS ? THREE.HalfFloatType : THREE.FloatType;
      }
      createAllFBO() {
        const type = this.getFloatType();
        const extensions = Common.renderer!.extensions;
        const compact = type === THREE.FloatType &&
          extensions.has('EXT_color_buffer_float') && extensions.has('OES_texture_float_linear');
        const opts: THREE.RenderTargetOptions = {
          type,
          depthBuffer: false,
          stencilBuffer: false,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          wrapS: THREE.ClampToEdgeWrapping,
          wrapT: THREE.ClampToEdgeWrapping
        };
        for (const key in this.fbos) {
          // 速度读取 XY，压力和散度只读取 R。保持原来的浮点精度和滤镜。
          const format = compact
            ? (key.startsWith('vel_') ? THREE.RGFormat : THREE.RedFormat)
            : THREE.RGBAFormat;
          this.fbos[key] = new THREE.WebGLRenderTarget(this.fboSize.x, this.fboSize.y, { ...opts, format });
        }
      }
      createShaderPass() {
        this.advection = new Advection({
          cellScale: this.cellScale,
          fboSize: this.fboSize,
          dt: this.options.dt,
          src: this.fbos.vel_0!,
          dst: this.fbos.vel_1!
        });
        this.externalForce = new ExternalForce({
          cellScale: this.cellScale,
          cursor_size: this.options.cursor_size,
          dst: this.fbos.vel_1!
        });
        this.viscousPass = new Viscous({
          cellScale: this.cellScale,
          boundarySpace: this.boundarySpace,
          viscous: this.options.viscous,
          src: this.fbos.vel_1!,
          dst: this.fbos.vel_viscous1!,
          dst_: this.fbos.vel_viscous0!,
          dt: this.options.dt
        });
        this.divergence = new Divergence({
          cellScale: this.cellScale,
          boundarySpace: this.boundarySpace,
          src: this.fbos.vel_viscous0!,
          dst: this.fbos.div!,
          dt: this.options.dt
        });
        this.poisson = new Poisson({
          cellScale: this.cellScale,
          boundarySpace: this.boundarySpace,
          src: this.fbos.div!,
          dst: this.fbos.pressure_1!,
          dst_: this.fbos.pressure_0!
        });
        this.pressure = new Pressure({
          cellScale: this.cellScale,
          boundarySpace: this.boundarySpace,
          src_p: this.fbos.pressure_0!,
          src_v: this.fbos.vel_viscous0!,
          dst: this.fbos.vel_0!,
          dt: this.options.dt
        });
      }
      calcSize() {
        // 先限制模拟的基准面积，再应用画质档位各自的分辨率比例。
        this.simulationScale = Math.min(1, Math.sqrt(MAX_SIMULATION_BASE_PIXELS / (Common.width * Common.height)))
        const resolution = this.simulationScale * this.options.resolution
        const width = Math.max(1, Math.round(resolution * Common.width))
        const height = Math.max(1, Math.round(resolution * Common.height))
        const px_x = 1.0 / width;
        const px_y = 1.0 / height;
        this.cellScale.set(px_x, px_y);
        this.fboSize.set(width, height);
      }
      resize() {
        this.calcSize();
        for (const key in this.fbos) {
          this.fbos[key]?.setSize(this.fboSize.x, this.fboSize.y);
        }
      }
      update() {
        if (this.options.isBounce) {
          this.boundarySpace.set(0, 0);
        } else {
          this.boundarySpace.copy(this.cellScale);
        }
        this.advection.update({
          dt: this.options.dt,
          isBounce: this.options.isBounce,
          BFECC: this.options.BFECC
        });
        this.externalForce.update({
          // 注入力半径以网格单元计量，降采样时同步缩放以保留屏幕上的作用范围。
          cursor_size: this.options.cursor_size * this.simulationScale,
          mouse_force: this.options.mouse_force,
          cellScale: this.cellScale
        });
        let vel: THREE.WebGLRenderTarget = this.fbos.vel_1!;
        if (this.options.isViscous) {
          vel = this.viscousPass.update({
            viscous: this.options.viscous,
            iterations: this.options.iterations_viscous,
            dt: this.options.dt
          });
        }
        this.divergence.update({ vel });
        const pressure = this.poisson.update({
          iterations: this.options.iterations_poisson
        });
        this.pressure.update({ vel, pressure });
      }
    }

    class Output {
      simulation!: Simulation;
      scene!: THREE.Scene;
      camera!: THREE.Camera;
      output!: THREE.Mesh;

      constructor() {
        this.init();
      }
      init() {
        this.simulation = new Simulation({});
        this.scene = new THREE.Scene();
        this.camera = new THREE.Camera();
        this.output = new THREE.Mesh(
          new THREE.PlaneGeometry(2, 2),
          new THREE.RawShaderMaterial({
            vertexShader: face_vert,
            fragmentShader: color_frag,
            transparent: true,
            depthWrite: false,
            uniforms: {
              velocity: { value: this.simulation.fbos.vel_0!.texture },
              boundarySpace: { value: new THREE.Vector2() },
              palette: { value: paletteTex },
              bgColor: { value: bgVec4 }
            }
          })
        );
        this.scene.add(this.output);
      }
      addScene(mesh: THREE.Mesh) {
        this.scene.add(mesh);
      }
      resize() {
        this.simulation.resize();
      }
      render() {
        if (!Common.renderer) return;
        Common.renderer.setRenderTarget(null);
        Common.renderer.render(this.scene, this.camera);
      }
      update() {
        this.simulation.update();
        this.render();
      }
    }

    class WebGLManager {
      props: {
        $wrapper: HTMLElement;
        autoDemo: boolean;
        pointerInteraction: boolean;
        autoSpeed: number;
        autoIntensity: number;
        takeoverDuration: number;
        autoResumeDelay: number;
        autoRampDuration: number;
      };
      output!: Output;
      autoDriver!: AutoDriver;
      lastUserInteraction: number;
      running = false;
      resizePending = false
      // 窗口失焦（切到别的 App/窗口）时默认暂停：否则即使被完全挡住，全屏流体模拟仍会一直满帧跑，
      // 是 Electron 端风扇狂转的主因之一（Chromium 的 backgroundThrottling 在本项目里被全局关闭了）。
      // 用户可关闭失焦暂停，把背景放在副屏时继续流动；最小化/隐藏仍会停。
      focused = typeof document !== 'undefined' ? document.hasFocus() : true;

      constructor(props: WebGLManager['props']) {
        this.props = props;
        Common.init(props.$wrapper);
        Mouse.init(props.$wrapper);
        Mouse.setPointerInteraction(props.pointerInteraction);
        Mouse.autoIntensity = props.autoIntensity;
        Mouse.takeoverDuration = props.takeoverDuration;
        this.lastUserInteraction = props.pointerInteraction ? performance.now() : -Infinity;
        Mouse.onInteract = () => {
          this.lastUserInteraction = performance.now();
          if (this.autoDriver) this.autoDriver.forceStop();
          this._wake();
        };
        this.autoDriver = new AutoDriver(Mouse, this, {
          enabled: props.autoDemo,
          speed: props.autoSpeed,
          resumeDelay: props.autoResumeDelay,
          rampDuration: props.autoRampDuration
        });
        this.init();
        document.addEventListener('visibilitychange', this._onVisibility);
        window.addEventListener('blur', this._onBlur);
        window.addEventListener('focus', this._onFocus);
        this.running = false;
      }
      setPointerInteraction(enabled: boolean) {
        if (Mouse.pointerInteraction === enabled) return;
        Mouse.setPointerInteraction(enabled);
        if (!enabled) {
          // 清掉旧悬停、接管和提帧窗口，自动漂流从当前位置继续。
          this.lastUserInteraction = -Infinity;
          this.autoDriver.forceStop();
        }
      }
      _onVisibility = () => {
        const hidden = document.hidden;
        if (hidden) {
          this.pause();
        } else if (!pausedRef.current && isVisibleRef.current && (this.focused || !pauseOnBlurRef.current)) {
          this.start();
        }
      };
      _onBlur = () => {
        this.focused = false;
        if (pauseOnBlurRef.current) this.pause();
      };
      _onFocus = () => {
        this.focused = true;
        if (!pausedRef.current && !document.hidden && isVisibleRef.current) this.start();
      };
      init() {
        this.props.$wrapper.prepend(Common.renderer!.domElement);
        this.output = new Output();
      }
      render() {
        // 调整尺寸时画布会被清空，和下一次绘制放在同一帧，停帧时保留旧画面。
        if (this.resizePending) {
          this.resizePending = false
          Common.resize()
          this.output.resize()
        }
        if (this.autoDriver) this.autoDriver.update();
        Mouse.update();
        Common.update();
        this.output.update();
      }
      _lastFrameMs = 0;
      _loop = () => {
        if (!this.running) return;
        rafRef.current = null;
        const now = performance.now()
        const held = backgroundHoldLeft(now)
        if (held > 0 || isScrolling(now)) {
          Mouse.coords_old.copy(Mouse.coords)
          this._schedule(held || SCROLL_QUIET_MS / 2)
          return
        }
        let cap = fpsCapRef.current;
        // 交互提帧:交互后的短窗口内改用 interactFpsCap,静置超时自动回落
        const boost = interactFpsCapRef.current;
        if (
          Mouse.pointerInteraction && boost !== undefined &&
          // 开始滚动即退出提帧，把 GPU 留给滚动合成。
          this.lastUserInteraction > Math.max(Mouse.lastWheel, lastScrollRef.current) &&
          now - this.lastUserInteraction < interactBoostMsRef.current
        ) {
          cap = boost;
        }
        if (cap > 0) {
          // -1ms 容差:避免 rAF 时间抖动导致周期性丢帧(如 30fps 变成 28fps)
          const left = 1000 / cap - 1 - (now - this._lastFrameMs);
          if (left > 0) {
            this._schedule(left);
            return;
          }
          this._lastFrameMs = now;
        }
        // 先排下一帧再绘制,绘制出错也不会断链
        this._schedule(cap > 0 ? 1000 / cap - 1 : 0);
        this.render();
      };
      /** 距下一次绘制还远就先睡到临近时刻，再对齐到显示帧；限帧时不必让主线程跟着高刷屏空转。 */
      _schedule(waitMs: number) {
        if (!this.running) return;
        this._unschedule();
        if (waitMs <= FRAME_ALIGN_MS * 2) {
          rafRef.current = requestAnimationFrame(this._loop);
          return;
        }
        wakeTimerRef.current = setTimeout(() => {
          wakeTimerRef.current = undefined;
          rafRef.current = requestAnimationFrame(this._loop);
        }, waitMs - FRAME_ALIGN_MS);
      }
      /** 指针开始交互时立刻回到逐帧检查，跟手提帧不必等睡醒。 */
      _wake() {
        if (wakeTimerRef.current !== undefined) this._schedule(0);
      }
      _unschedule() {
        clearTimeout(wakeTimerRef.current);
        wakeTimerRef.current = undefined;
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      start() {
        if (this.running) return;
        this.running = true;
        this._schedule(0);
      }
      pause() {
        this.running = false;
        this._unschedule();
      }
      dispose() {
        try {
          document.removeEventListener('visibilitychange', this._onVisibility);
          window.removeEventListener('blur', this._onBlur);
          window.removeEventListener('focus', this._onFocus);
          Mouse.dispose();
          if (Common.renderer) {
            const canvas = Common.renderer.domElement;
            if (canvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
            Common.renderer.dispose();
            Common.renderer.forceContextLoss();
          }
        } catch (_e) {
          void 0;
        }
      }
    }

    const container = mountRef.current;
    container.style.position = container.style.position || 'relative';
    container.style.overflow = container.style.overflow || 'hidden';

    const webgl = new WebGLManager({
      $wrapper: container,
      autoDemo,
      pointerInteraction,
      autoSpeed,
      autoIntensity,
      takeoverDuration,
      autoResumeDelay,
      autoRampDuration
    });
    webglRef.current = webgl;

    const applyOptionsFromProps = () => {
      if (!webglRef.current) return;
      const sim = webglRef.current.output?.simulation;
      if (!sim) return;
      const prevRes = sim.options.resolution;
      Object.assign(sim.options, {
        mouse_force: mouseForce,
        cursor_size: cursorSize,
        isViscous,
        viscous,
        iterations_viscous: iterationsViscous,
        iterations_poisson: iterationsPoisson,
        dt,
        BFECC,
        resolution,
        isBounce
      });
      if (resolution !== prevRes) {
        sim.resize();
      }
    };
    applyOptionsFromProps();

    if (!pausedRef.current && !document.hidden && (webgl.focused || !pauseOnBlurRef.current)) webgl.start();

    // IntersectionObserver to pause rendering when not visible
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        const isVisible = entry.isIntersecting && entry.intersectionRatio > 0;
        isVisibleRef.current = isVisible;
        if (!webglRef.current) return;
        if (!pausedRef.current && isVisible && !document.hidden && (webglRef.current.focused || !pauseOnBlurRef.current)) {
          webglRef.current.start();
        } else {
          webglRef.current.pause();
        }
      },
      { threshold: [0, 0.01, 0.1] }
    );
    io.observe(container);
    intersectionObserverRef.current = io;

    // 拖动期间由 CSS 缩放旧画布，等容器稳定后统一调整输出和模拟纹理。
    let resizeTimer: ReturnType<typeof setTimeout> | undefined
    const ro = new ResizeObserver(() => {
      clearTimeout(resizeTimer)
      webgl.resizePending = false
      resizeTimer = setTimeout(() => { webgl.resizePending = true }, RESIZE_SETTLE_MS)
    })
    ro.observe(container);
    resizeObserverRef.current = ro;

    return () => {
      clearTimeout(resizeTimer)
      clearTimeout(wakeTimerRef.current);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (resizeObserverRef.current) {
        try {
          resizeObserverRef.current.disconnect();
        } catch (_e) {
          void 0;
        }
      }
      if (intersectionObserverRef.current) {
        try {
          intersectionObserverRef.current.disconnect();
        } catch (_e) {
          void 0;
        }
      }
      if (webglRef.current) {
        webglRef.current.dispose();
      }
      webglRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- colors/autoSpeed/autoIntensity 走热更新路径，不重建模拟
  }, [
    BFECC,
    cursorSize,
    dt,
    isBounce,
    isViscous,
    iterationsPoisson,
    iterationsViscous,
    mouseForce,
    resolution,
    viscous,
    autoDemo,
    takeoverDuration,
    autoResumeDelay,
    autoRampDuration
  ]);

  // 跟随开关只更新输入监听，不重建流体场景与 WebGL 上下文。
  useEffect(() => {
    webglRef.current?.setPointerInteraction(pointerInteraction);
  }, [pointerInteraction]);

  useEffect(() => {
    if (!pauseWhileScrolling) return
    const owner = mountRef.current?.ownerDocument
    if (!owner) return
    // 捕获嵌套容器实际发生的滚动，覆盖滚动条拖动、键盘和触控板惯性。
    const onScroll = () => { lastScrollRef.current = performance.now() }
    owner.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => {
      owner.removeEventListener('scroll', onScroll, true)
      lastScrollRef.current = -Infinity
    }
  }, [pauseWhileScrolling])

  // 失焦暂停与遮挡暂停只同步运行状态，不重建流体：
  // 关掉失焦暂停后即便窗口已失焦也立即续跑；被封面遮住时停帧并在揭开后接着画。
  useEffect(() => {
    const webgl = webglRef.current;
    if (!webgl || document.hidden || !isVisibleRef.current) return;
    if (paused) webgl.pause();
    else if (webgl.focused || !pauseOnBlur) webgl.start();
    else webgl.pause();
  }, [pauseOnBlur, paused]);

  // colors 变化：补间旧→新调色板并热替换 palette uniform，避免重建整个模拟
  useEffect(() => {
    const from = colorsRef.current;
    const to = colors;
    colorsRef.current = colors;
    const webgl = webglRef.current;
    const mesh = webgl?.output?.output as THREE.Mesh | undefined;
    const mat = mesh?.material as THREE.RawShaderMaterial | undefined;
    const uniform = mat?.uniforms?.palette as { value: THREE.DataTexture } | undefined;
    if (!uniform || from === to) return;

    const n = Math.max(from.length, to.length);
    const fromC = Array.from({ length: n }, (_, i) => new THREE.Color(from[i % from.length]));
    const toC = Array.from({ length: n }, (_, i) => new THREE.Color(to[i % to.length]));
    const start = performance.now();
    const DURATION = 800;
    let raf = 0;

    const step = (now: number) => {
      const t = Math.min(1, (now - start) / DURATION);
      const mixed = fromC.map((c, i) => `#${c.clone().lerp(toC[i], t).getHexString()}`);
      const tex = makePaletteTexture(mixed);
      const old = uniform.value;
      uniform.value = tex;
      old?.dispose?.();
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [colors]);

  useEffect(() => {
    const webgl = webglRef.current;
    if (!webgl) return;
    const sim = webgl.output?.simulation;
    if (!sim) return;
    const prevRes = sim.options.resolution;
    Object.assign(sim.options, {
      mouse_force: mouseForce,
      cursor_size: cursorSize,
      isViscous,
      viscous,
      iterations_viscous: iterationsViscous,
      iterations_poisson: iterationsPoisson,
      dt,
      BFECC,
      resolution,
      isBounce
    });
    if (webgl.autoDriver) {
      webgl.autoDriver.enabled = autoDemo;
      webgl.autoDriver.speed = autoSpeed;
      webgl.autoDriver.resumeDelay = autoResumeDelay;
      webgl.autoDriver.rampDurationMs = autoRampDuration * 1000;
      if (webgl.autoDriver.mouse) {
        webgl.autoDriver.mouse.autoIntensity = autoIntensity;
        webgl.autoDriver.mouse.takeoverDuration = takeoverDuration;
      }
    }
    if (resolution !== prevRes) {
      sim.resize();
    }
  }, [
    mouseForce,
    cursorSize,
    isViscous,
    viscous,
    iterationsViscous,
    iterationsPoisson,
    dt,
    BFECC,
    resolution,
    isBounce,
    autoDemo,
    autoSpeed,
    autoIntensity,
    takeoverDuration,
    autoResumeDelay,
    autoRampDuration
  ]);

  return (
    <div
      ref={mountRef}
      className={`${styles.container} ${className}`}
      style={style}
    />
  );
}
