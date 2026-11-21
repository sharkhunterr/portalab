// Portalab — ambient/paintmix: the « paintmix » ambience (spec 028, B2) — stirred paint drawn sharp at the
// screen's resolution: the edges between two colours one pixel wide whatever the screen (from the field's
// own slope, measured a pixel away), fine bristle strokes lying along the swirls, thick paint lit from the
// top left with a glint on its ridges, and a canvas grain.
vec3 paintColour(float x, float w) {
  x = fract(x);
  vec3 c0 = vec3(0.55, 0.12, 0.16);
  vec3 c1 = vec3(0.86, 0.36, 0.2);
  vec3 c2 = vec3(0.98, 0.52, 0.42);
  vec3 c3 = vec3(0.96, 0.7, 0.28);
  vec3 c4 = vec3(0.98, 0.9, 0.76);
  vec3 c = mix(c0, c1, smoothstep(0.2 - w, 0.2 + w, x));
  c = mix(c, c2, smoothstep(0.4 - w, 0.4 + w, x));
  c = mix(c, c3, smoothstep(0.6 - w, 0.6 + w, x));
  c = mix(c, c4, smoothstep(0.8 - w, 0.8 + w, x));
  return mix(c, c0, smoothstep(1.0 - 2.0 * w, 1.0, x));
}
float edgeOf(vec2 uv) {
  return smoothstep(0.18, 0.62, length((uv - 0.5) * vec2(1.25, 1.0)));
}
// the paint stirred: each point carried along a few turns of the spoon
vec2 stir(vec2 p, float t) {
  vec2 q = p * 1.5;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    q += 0.32 * vec2(sin(q.y * 1.8 + t * 0.06 + fi * 1.7), cos(q.x * 1.5 - t * 0.05 + fi * 2.3));
  }
  return q;
}
// which paint is here: large swirls, smaller eddies, and a little detail in them
float field(vec2 q, float t) {
  return noise(q * 0.8 + vec2(t * 0.012, -t * 0.008)) * 0.6
       + noise(q * 1.9 - t * 0.01) * 0.28
       + noise(q * 4.6 + 3.1) * 0.12;
}
// the bristles' marks, lying along the paint's own lines, each of its own weight
float bristles(float v, vec2 q) {
  return noise(vec2(v * 90.0, (q.x + q.y) * 1.3));
}

void main() {
  vec2 uv;
  vec2 p = coords(uv);
  float t = u_time;
  float e = 1.0 / u_res.y; // one pixel
  vec2 q = stir(p, t);
  vec2 qx = stir(p + vec2(e, 0.0), t);
  vec2 qy = stir(p + vec2(0.0, e), t);
  float v = field(q, t);
  float vx = field(qx, t);
  float vy = field(qy, t);
  vec2 dv = vec2(vx - v, vy - v); // the field's change over one pixel
  float slope = length(dv);

  // the colours, their edges anti-aliased over about a pixel (not blurred over twenty)
  float x = v * 1.6 + 0.04 * sin(t * 0.03);
  vec3 col = paintColour(x, max(slope * 1.6, 0.0008));

  // the bristles, faded where they would be finer than a pixel (no shimmer)
  float fade = 1.0 - smoothstep(0.22, 0.45, slope * 90.0);
  float b = bristles(v, q);
  vec2 relief = vec2(bristles(vx, qx) - b, bristles(vy, qy) - b) * fade;
  col *= 0.9 + 0.2 * b * fade;

  // thick paint: lit from the top left, a glint where a ridge faces the light
  vec3 n = normalize(vec3(-relief * 2.4, 1.0));
  vec3 l = normalize(vec3(-0.5, 0.55, 0.7));
  float shade = 1.0 + (dot(n, l) - l.z) * 1.1;
  float glint = pow(clamp(dot(reflect(-l, n), vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 28.0) * 0.22 * fade;
  col = col * shade + glint;

  // the canvas under the paint: a fine weave, the same on every screen
  vec2 cell = mod(gl_FragCoord.xy, 4.0);
  float weave = (step(2.0, cell.x) - 0.5) * (step(2.0, cell.y) - 0.5) * 0.035;
  col += weave + (hash(floor(mod(gl_FragCoord.xy, 97.0))) - 0.5) * 0.025;

  gl_FragColor = over(vec4(0.0), clamp(col, 0.0, 1.0), 0.3 + 0.42 * edgeOf(uv));
}
