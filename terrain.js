// Sugarloaf Park is drawn in local meters: east, north, elevation.
// All geometry is prepared once; turning the diorama only moves its camera.
// Scale relief above the grid minimum for the diorama and its attached trail.
const verticalScale = 1.30;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mix = (a, b, t) => a + (b - a) * t;

function inside(x, y, ring) {
  let result = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i],
      b = ring[j];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0])
      result = !result;
  }
  return result;
}

// A signed distance to the surveyed park edge lets the wash turn with the hill.
// Store one sample per terrain grid point and interpolate it across every surface.
function parkDistanceField(grid, park) {
  const samples = new Uint8Array(grid.rows * grid.cols);
  for (let j = 0; j < grid.rows; j++) {
    for (let i = 0; i < grid.cols; i++) {
      const x = grid.x0 + i * grid.step,
        y = grid.y0 + j * grid.step;
      let nearest = Infinity;
      for (let n = 0; n < park.length; n++) {
        const a = park[n],
          b = park[(n + 1) % park.length];
        const dx = b[0] - a[0],
          dy = b[1] - a[1];
        const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
        nearest = Math.min(nearest, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
      }
      const signed = inside(x, y, park) ? nearest : -nearest;
      samples[j * grid.cols + i] = Math.round(clamp((signed + 24) / 64, 0, 1) * 255);
    }
  }
  return samples;
}

// A terrain vertex stores local east, north, elevation, and a lighting sample.
function inkMesh() {
  const buffer = [];
  function quad(a, b, c, d) {
    buffer.push(...a, ...b, ...c, ...a, ...c, ...d);
  }
  return { buffer, quad };
}

function makeGround(geo) {
  const { grid } = geo;
  const base = grid.z.reduce((m, z) => Math.min(m, z), Infinity);
  const at = (i, j) => (grid.z[j * grid.cols + i] - base) * verticalScale;
  function h(x, y) {
    const gx = clamp((x - grid.x0) / grid.step, 0, grid.cols - 1),
      gy = clamp((y - grid.y0) / grid.step, 0, grid.rows - 1);
    const i = Math.min(Math.floor(gx), grid.cols - 2),
      j = Math.min(Math.floor(gy), grid.rows - 2);
    const tx = gx - i,
      ty = gy - j;
    // Match the diagonal used by the terrain triangles.
    if (tx >= ty) return at(i, j) * (1 - tx) + at(i + 1, j) * (tx - ty) + at(i + 1, j + 1) * ty;
    return at(i, j) * (1 - ty) + at(i + 1, j + 1) * tx + at(i, j + 1) * (ty - tx);
  }
  return { base, h, at };
}

function addTerrain(scene, geo, ground, field) {
  const { grid } = geo,
    { at } = ground;
  // Average the lighting slope over a 16 m radius so each face reads as one
  // shape. The mesh, contours and trail still use the original grid heights.
  const radius = 4;
  const vertices = grid.z.map((_, index) => {
    const i = index % grid.cols,
      j = Math.floor(index / grid.cols);
    const left = Math.max(0, i - radius), right = Math.min(grid.cols - 1, i + radius);
    const bottom = Math.max(0, j - radius), top = Math.min(grid.rows - 1, j + radius);
    const sw = at(left, bottom), se = at(right, bottom);
    const nw = at(left, top), ne = at(right, top);
    const dx = (se - sw + 2 * (at(right, j) - at(left, j)) + ne - nw)
      / (4 * (right - left) * grid.step);
    const dy = (nw - sw + 2 * (at(i, top) - at(i, bottom)) + ne - se)
      / (4 * (top - bottom) * grid.step);
    const light = (0.48 - 0.78 * dx + 0.53 * dy) / Math.hypot(1, dx, dy);
    return [
      grid.x0 + i * grid.step,
      grid.y0 + j * grid.step,
      at(i, j),
      clamp(0.24 - 0.26 * light, 0.04, 0.42),
    ];
  });
  const p = (i, j) => vertices[j * grid.cols + i];
  for (let j = 0; j < grid.rows - 1; j++) {
    for (let i = 0; i < grid.cols - 1; i++) {
      if (field[j * grid.cols + i] === 0) continue;
      const a = p(i, j),
        b = p(i + 1, j),
        c = p(i + 1, j + 1),
        d = p(i, j + 1);
      scene.solid.quad(a, b, c, d);
    }
  }
}

function densify(line, maxStep = 2.2) {
  const points = [];
  for (let i = 0; i < line.length; i++) {
    const p = line[i],
      a = points.at(-1);
    if (a) {
      const length = Math.hypot(p[0] - a[0], p[1] - a[1]);
      if (length < 0.02) continue;
      const n = Math.ceil(length / maxStep);
      for (let k = 1; k < n; k++) points.push([mix(a[0], p[0], k / n), mix(a[1], p[1], k / n)]);
    }
    points.push(p);
  }
  return points;
}
// Each side of the stroke shares the surveyed centerline. The vertex shader
// expands it perpendicular to the projected tangent, so it stays legible on a phone.
function makeTrail(course, ground) {
  const points = densify(course.points, 1.6).map(([x, y]) => [x, y, ground.h(x, y) + 0.45]);
  const distance = [0];
  const mesh = inkMesh();
  let previous;
  for (let i = 0; i < points.length; i++) {
    const p = points[i],
      a = points[Math.max(0, i - 1)],
      b = points[Math.min(points.length - 1, i + 1)];
    if (i) distance.push(distance[i - 1] + Math.hypot(p[0] - a[0], p[1] - a[1]));
    const vertex = [...p, distance[i], b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const sides = [
      [...vertex, 1],
      [...vertex, -1],
    ];
    if (previous) mesh.quad(previous[0], previous[1], sides[1], sides[0]);
    previous = sides;
  }
  return { ...mesh, points, distance };
}
function buildModel(geo, course, field) {
  const ground = makeGround(geo);
  const scene = { solid: inkMesh(), trail: makeTrail(course, ground), ground };
  addTerrain(scene, geo, ground, field);
  return scene;
}

const VERTEX = `
attribute vec4 vertex, trailEdge;
uniform vec3 origin, right, up, toward;
uniform vec2 scale, strokeScale;
uniform float pointSize, verticalScale;
varying highp vec3 local;
varying highp float inkOrDistance;
void main() {
  vec3 p = vertex.xyz - origin;
  gl_Position = vec4(dot(p,right)*scale.x, dot(p,up)*scale.y, -dot(p,toward)/680.0, 1.0);
  if (trailEdge.w != 0.0) {
    vec2 tangent = vec2(dot(trailEdge.xyz, right), dot(trailEdge.xyz, up));
    vec2 normal = vec2(-tangent.y, tangent.x) / max(length(tangent), 0.0001);
    gl_Position.xy += normal * strokeScale * trailEdge.w;
    gl_Position.z -= 0.002;
  }
  gl_PointSize = max(pointSize,1.0);
  // Contour intervals use the original survey meters.
  local = vec3(vertex.xy, vertex.z / verticalScale);
  inkOrDistance = vertex.w;
}`;
const FRAGMENT = `
precision highp float;
uniform vec4 fieldTransform;
uniform sampler2D edgeField;
uniform float routeInk, opacity, pointSize, altitudeBase, pixelRatio, pixelHeight;
uniform vec2 coveredRange;
varying highp vec3 local;
varying highp float inkOrDistance;
float contour(float z, float period, float width, float dz) {
  float gap = abs(mod(z+period*0.5,period)-period*0.5);
  float halfWidth = dz * width * pixelRatio;
  float line = 1.0-smoothstep(halfWidth-dz*0.5,halfWidth+dz*0.5,gap);
  return line*smoothstep(1.6,3.8,period/dz);
}
void main() {
  vec3 ink = vec3(0.067, 0.176, 0.239);
  if (pointSize > 0.0) {
    float radius = 2.0 * distance(gl_PointCoord, vec2(0.5));
    if (radius > 1.0) discard;
    vec3 color = mix(vec3(1.0, 0.86, 0.24), ink, smoothstep(0.53, 0.72, radius));
    gl_FragColor = vec4(color, 1.0 - smoothstep(0.84,1.0,radius));
    return;
  }
  if (routeInk > 0.5) {
    bool traveled = routeInk > 1.5;
    if (traveled && (inkOrDistance < coveredRange.x || inkOrDistance > coveredRange.y)) discard;
    gl_FragColor = vec4(traveled ? vec3(1.0, 0.949, 0.839) : ink, opacity);
    return;
  }
  float z = local.z + altitudeBase;
#ifdef SCREEN_CONTOURS
  float dz = max(fwidth(z),0.008);
#else
  float dz = pixelHeight;
#endif
  float minor = contour(z,3.0,0.30,dz);
  float major = contour(z,12.0,0.50,dz);
  float lineInk = max(0.18*minor,0.44*major);
  float edge = texture2D(edgeField,local.xy*fieldTransform.xy+fieldTransform.zw).r*64.0-24.0;
  float drift = 1.7*sin(local.x*0.065+local.y*0.034) + 1.3*cos(local.y*0.096);
  float feather = smoothstep(-1.0,16.0,edge+drift);
  if(feather < 0.002) discard;
  float shadow = smoothstep(0.145, 0.152, inkOrDistance);
  vec3 face = mix(vec3(1.0, 0.941, 0.816), ink, shadow);
  float faceAlpha = mix(0.64, 0.36, shadow);
  // Composite the navy contours over the face before fading the park boundary.
  float alpha = faceAlpha + lineInk * (1.0 - faceAlpha);
  gl_FragColor = vec4(mix(face, ink, lineInk / alpha), alpha * feather * opacity);
}`;

function makeProgram(gl) {
  const shader = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const contourSupport = gl.getExtension("OES_standard_derivatives")
    ? "#extension GL_OES_standard_derivatives : enable\n#define SCREEN_CONTOURS\n"
    : "";
  const p = gl.createProgram(),
    vs = shader(gl.VERTEX_SHADER, VERTEX),
    fs = shader(gl.FRAGMENT_SHADER, contourSupport + FRAGMENT);
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}

/** Render the local survey model. Call setProgress with cumulative horizontal
 * distance normalized to [0,1], shared by the profile and moving runner. */
export async function createScene(canvas, geo, course, callbacks = {}) {
  if (!geo?.grid?.z?.length || !course?.points?.length)
    throw new Error("Park geometry is unavailable.");
  const gl = canvas.getContext("webgl", {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
    depth: true,
    powerPreference: "low-power",
  });
  if (!gl) throw new Error("This browser can display the still illustration of Sugarloaf.");
  const program = makeProgram(gl);
  gl.useProgram(program);
  const vertex = gl.getAttribLocation(program, "vertex");
  const trailEdge = gl.getAttribLocation(program, "trailEdge");
  const uniforms = Object.fromEntries(
    [
      "origin",
      "right",
      "up",
      "toward",
      "scale",
      "strokeScale",
      "coveredRange",
      "fieldTransform",
      "routeInk",
      "opacity",
      "pointSize",
      "altitudeBase",
      "verticalScale",
      "pixelRatio",
      "pixelHeight",
    ].map((k) => [k, gl.getUniformLocation(program, k)]),
  );
  const { grid, park } = geo;
  const field = parkDistanceField(grid, park);
  const edgeTexture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, edgeTexture);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.LUMINANCE,
    grid.cols,
    grid.rows,
    0,
    gl.LUMINANCE,
    gl.UNSIGNED_BYTE,
    field,
  );
  for (const parameter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) {
    gl.texParameteri(gl.TEXTURE_2D, parameter, gl.LINEAR);
  }
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) {
    gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
  }
  gl.uniform1i(gl.getUniformLocation(program, "edgeField"), 0);
  const sx = 1 / (grid.cols * grid.step),
    sy = 1 / (grid.rows * grid.step);
  gl.uniform4f(
    uniforms.fieldTransform,
    sx,
    sy,
    (grid.step / 2 - grid.x0) * sx,
    (grid.step / 2 - grid.y0) * sy,
  );
  const scene = buildModel(geo, course, field);
  const upload = (values, mode, stride = 4) => {
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(values), mode);
    return { buffer, count: values.length / stride, stride };
  };
  const buffers = {};
  for (const name of ["solid", "trail"]) {
    buffers[name] = upload(scene[name].buffer, gl.STATIC_DRAW, name === "trail" ? 8 : 4);
    scene[name].buffer.length = 0;
  }
  buffers.marker = upload([0, 0, 0, 1], gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(vertex);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.uniform1f(uniforms.altitudeBase, scene.ground.base);
  gl.uniform1f(uniforms.verticalScale, verticalScale);
  // Size the camera from the park itself. A given tilt keeps the same scale
  // for the full turn, while its asymmetric silhouette stays centered.
  const framing = park.map(([x, y]) => [x, y, scene.ground.h(x, y)]);
  for (let j = 0; j < grid.rows; j += 4) {
    for (let i = 0; i < grid.cols; i += 4) {
      if (field[j * grid.cols + i] < 96) continue;
      framing.push([grid.x0 + i * grid.step, grid.y0 + j * grid.step, scene.ground.at(i, j)]);
    }
  }
  const spans = [];
  let widest = 0;
  for (let i = 0; i < framing.length; i++) {
    const a = framing[i];
    for (let j = i + 1; j < framing.length; j++) {
      const b = framing[j];
      const horizontal = Math.hypot(a[0] - b[0], a[1] - b[1]);
      widest = Math.max(widest, horizontal);
      spans.push([horizontal, Math.abs(a[2] - b[2])]);
    }
  }
  let lastPitch = -1,
    tallest = 0;
  const { points: trailPoints, distance: distances } = scene.trail;
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const startingAngle = 3.36,
    startingTilt = 0.78;
  let yaw = startingAngle,
    tilt = startingTilt,
    view = "orbit",
    rotation = true;
  let progress = 0,
    reversed = false,
    visible = true,
    frame = 0,
    lastTime = 0,
    disposed = false;
  let markerKey = -1,
    activePointer = null;
  function draw(batch, opacity = 1, mode = gl.TRIANGLES) {
    if (!batch.count) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, batch.buffer);
    gl.vertexAttribPointer(vertex, 4, gl.FLOAT, false, batch.stride * 4, 0);
    if (batch === buffers.trail) {
      gl.enableVertexAttribArray(trailEdge);
      gl.vertexAttribPointer(trailEdge, 4, gl.FLOAT, false, 32, 16);
    } else {
      gl.disableVertexAttribArray(trailEdge);
      gl.vertexAttrib4f(trailEdge, 0, 0, 0, 0);
    }
    gl.uniform1f(uniforms.opacity, opacity);
    gl.drawArrays(mode, 0, batch.count);
  }
  function render() {
    if (disposed || gl.isContextLost()) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width * dpr)),
      height = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const overhead = view === "overhead";
    const angle = overhead ? 0 : yaw,
      pitch = overhead ? Math.PI / 2 : tilt;
    const sa = Math.sin(angle),
      ca = Math.cos(angle),
      sp = Math.sin(pitch),
      cp = Math.cos(pitch);
    gl.uniform3f(uniforms.right, ca, sa, 0);
    gl.uniform3f(uniforms.up, -sa * sp, ca * sp, cp);
    gl.uniform3f(uniforms.toward, sa * cp, -ca * cp, sp);
    let left = Infinity,
      right = -Infinity,
      bottom = Infinity,
      top = -Infinity;
    for (const [x, y, z] of framing) {
      const across = x * ca + y * sa,
        above = (-x * sa + y * ca) * sp + z * cp;
      left = Math.min(left, across);
      right = Math.max(right, across);
      bottom = Math.min(bottom, above);
      top = Math.max(top, above);
    }
    const centerX = (left + right) / 2,
      centerY = (bottom + top) / 2;
    gl.uniform3f(
      uniforms.origin,
      centerX * ca - centerY * sa * sp,
      centerX * sa + centerY * ca * sp,
      centerY * cp,
    );
    if (pitch !== lastPitch) {
      tallest = 0;
      for (const [horizontal, vertical] of spans)
        tallest = Math.max(tallest, horizontal * sp + vertical * cp);
      lastPitch = pitch;
    }
    const px = Math.min(width / (widest + 12), height / (tallest + 12));
    gl.uniform1f(uniforms.pixelRatio, dpr);
    gl.uniform1f(uniforms.pixelHeight, Math.max(0.018, 0.24 / px));
    gl.uniform2f(uniforms.scale, (2 * px) / width, (2 * px) / height);
    gl.depthFunc(gl.LEQUAL);
    gl.uniform1f(uniforms.pointSize, 0);
    gl.uniform1f(uniforms.routeInk, 0);
    // Resolve the visible surface before printing its translucent ink on the stripes.
    gl.colorMask(false, false, false, false);
    draw(buffers.solid);
    gl.colorMask(true, true, true, true);
    gl.depthMask(false);
    draw(buffers.solid);
    const length = distances.at(-1);
    const target = (reversed ? 1 - progress : progress) * length;
    gl.uniform2f(uniforms.coveredRange, reversed ? target : 0, reversed ? length : target);
    const lineWidth = clamp(rect.width * 0.008, 4, 6) * dpr;
    function drawTrail(pass, stroke, hiddenAlpha) {
      gl.uniform1f(uniforms.routeInk, pass);
      gl.uniform2f(uniforms.strokeScale, stroke / width, stroke / height);
      gl.depthFunc(gl.GREATER);
      draw(buffers.trail, hiddenAlpha);
      gl.depthFunc(gl.LEQUAL);
      draw(buffers.trail);
    }
    drawTrail(1, lineWidth, 0.34);
    if (progress > 0) drawTrail(2, lineWidth * 0.5, 0.55);
    if (markerKey !== target) {
      let i = 1;
      while (i < distances.length - 1 && distances[i] < target) i++;
      const fraction = (target - distances[i - 1]) / (distances[i] - distances[i - 1] || 1);
      const a = trailPoints[i - 1],
        b = trailPoints[i];
      const position = a.map((value, axis) => mix(value, b[axis], fraction));
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers.marker.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array([...position, 1]));
      markerKey = target;
    }
    gl.disable(gl.DEPTH_TEST);
    gl.uniform1f(uniforms.pointSize, 10.5 * dpr);
    draw(buffers.marker, 1, gl.POINTS);
    gl.enable(gl.DEPTH_TEST);
  }
  const animate = (time) => {
    frame = 0;
    if (disposed || !visible || document.hidden) {
      lastTime = 0;
      return;
    }
    const spinning = rotation && view === "orbit" && !motion.matches && !activePointer?.engaged;
    if (spinning && lastTime) yaw += Math.min(time - lastTime, 60) * 0.000082;
    lastTime = time;
    render();
    if (spinning) frame = requestAnimationFrame(animate);
  };
  function schedule() {
    if (!disposed && !frame && visible && !document.hidden) frame = requestAnimationFrame(animate);
  }
  function down(e) {
    if (view === "overhead" || e.button !== 0 || activePointer) return;
    activePointer = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      engaged: false,
    };
  }
  function move(e) {
    const p = activePointer;
    if (!p || e.pointerId !== p.id) return;
    if (!p.engaged) {
      const dx = Math.abs(e.clientX - p.startX),
        dy = Math.abs(e.clientY - p.startY);
      if (Math.max(dx, dy) < 3) return;
      if (e.pointerType === "touch" && dy > dx) {
        activePointer = null;
        return;
      }
      p.engaged = true;
      lastTime = 0;
      canvas.setPointerCapture?.(p.id);
      canvas.style.cursor = "grabbing";
    }
    yaw -= (e.clientX - p.x) * 0.008;
    if (e.pointerType !== "touch") tilt = clamp(tilt + (e.clientY - p.y) * 0.004, 0.28, 1.14);
    p.x = e.clientX;
    p.y = e.clientY;
    schedule();
  }
  function end(e) {
    if (activePointer?.id === e.pointerId) {
      activePointer = null;
      canvas.style.cursor = view === "overhead" ? "default" : "grab";
      if (canvas.hasPointerCapture?.(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      lastTime = 0;
      schedule();
    }
  }
  function key(e) {
    if (
      view === "overhead" ||
      !["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home"].includes(e.key)
    )
      return;
    e.preventDefault();
    lastTime = 0;
    if (e.key === "ArrowLeft") yaw -= 0.13;
    if (e.key === "ArrowRight") yaw += 0.13;
    if (e.key === "ArrowUp") tilt = clamp(tilt + 0.09, 0.28, 1.14);
    if (e.key === "ArrowDown") tilt = clamp(tilt - 0.09, 0.28, 1.14);
    if (e.key === "Home") {
      yaw = startingAngle;
      tilt = startingTilt;
    }
    schedule();
  }
  const resumeFrames = () => {
    lastTime = 0;
    schedule();
  };
  const contextLost = (e) => {
    e.preventDefault();
    rotation = false;
    callbacks.onContextLost?.();
  };
  const contextRestored = () => callbacks.onContextRestored?.();
  const listeners = [
    [canvas, "pointerdown", down],
    [canvas, "pointermove", move],
    [window, "pointerup", end],
    [canvas, "pointercancel", end],
    [canvas, "lostpointercapture", end],
    [canvas, "keydown", key],
    [canvas, "webglcontextlost", contextLost],
    [canvas, "webglcontextrestored", contextRestored],
    [document, "visibilitychange", resumeFrames],
    [motion, "change", resumeFrames],
  ];
  for (const [target, event, handler] of listeners) target.addEventListener(event, handler);
  canvas.style.touchAction = "pan-y";
  canvas.style.cursor = "grab";
  const resize = new ResizeObserver(schedule);
  resize.observe(canvas);
  const observer = new IntersectionObserver((entries) => {
    visible = entries[0].isIntersecting;
    lastTime = 0;
    if (visible) schedule();
  });
  observer.observe(canvas);
  render();
  schedule();
  return {
    render,
    setView(next) {
      view = next === "overhead" ? "overhead" : "orbit";
      lastTime = 0;
      canvas.style.cursor = view === "overhead" ? "default" : "grab";
      schedule();
    },
    setRotation(enabled) {
      rotation = Boolean(enabled);
      lastTime = 0;
      schedule();
    },
    setProgress(value, reverse = false) {
      reversed = reverse;
      progress = clamp(Number(value) || 0, 0, 1);
      schedule();
    },
    capture() {
      render();
      return canvas.toDataURL("image/png");
    },
    destroy() {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      observer.disconnect();
      for (const [target, event, handler] of listeners) target.removeEventListener(event, handler);
      for (const b of Object.values(buffers)) gl.deleteBuffer(b.buffer);
      gl.deleteTexture(edgeTexture);
      gl.deleteProgram(program);
    },
  };
}
