export function createContext(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });
  if (!gl) throw new Error('WebGL2 is required and not available in this browser.');
  track(gl);
  return gl;
}

type Drop = () => void;
const held = new WeakMap<WebGL2RenderingContext, Drop[]>();

/**
 * Keeps a list of everything made on a context, so that a finished game can
 * hand it all back. One canvas serves every game: without this each level added
 * its textures to the last one's, until a phone took the picture away.
 */
function track(gl: WebGL2RenderingContext): void {
  if (held.has(gl)) return;
  const drops: Drop[] = [];
  held.set(gl, drops);
  const watch = <T>(make: () => T, drop: (o: T) => void) => (): T => {
    const o = make();
    if (o) drops.push(() => drop(o));
    return o;
  };
  gl.createTexture = watch(gl.createTexture.bind(gl), (o) => gl.deleteTexture(o));
  gl.createBuffer = watch(gl.createBuffer.bind(gl), (o) => gl.deleteBuffer(o));
  gl.createFramebuffer = watch(gl.createFramebuffer.bind(gl), (o) => gl.deleteFramebuffer(o));
  gl.createVertexArray = watch(gl.createVertexArray.bind(gl), (o) => gl.deleteVertexArray(o));
  gl.createProgram = watch(gl.createProgram.bind(gl), (o) => gl.deleteProgram(o));
}

/** Deletes everything made on a context. */
export function release(gl: WebGL2RenderingContext): void {
  for (const drop of held.get(gl)?.splice(0) ?? []) drop();
}

/** How many things a context holds, for the tests in a browser. */
export function holding(gl: WebGL2RenderingContext): number {
  return held.get(gl)?.length ?? 0;
}

export function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`shader compile failed: ${log}`);
  }
  return sh;
}

export function program(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
  const p = gl.createProgram()!;
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(p);
    gl.deleteProgram(p);
    throw new Error(`program link failed: ${log}`);
  }
  return p;
}

export function uniforms(
  gl: WebGL2RenderingContext,
  p: WebGLProgram,
  names: string[],
): Record<string, WebGLUniformLocation | null> {
  const out: Record<string, WebGLUniformLocation | null> = {};
  for (const n of names) out[n] = gl.getUniformLocation(p, n);
  return out;
}
