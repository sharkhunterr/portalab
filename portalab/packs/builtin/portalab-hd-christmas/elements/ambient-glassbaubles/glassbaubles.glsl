// Portalab — ambient/glassbaubles: big glass baubles hanging from a fir garland, swaying and slowly turning,
// the room's window and its little lights caught in their glass, soft out-of-focus lights behind (HD)

// a field of soft round lights out of focus: a disk, a slightly brighter ring, breathing slowly
vec4 bokeh(vec4 o, vec2 c, float scale, float t, float seed, float amount) {
  vec2 g = c * scale + vec2(seed * 3.7 + 0.35 * sin(t * 0.07 + seed), -t * 0.045);
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  float h = hash(id + seed);
  vec2 at = (vec2(hash(id + seed + 1.7), hash(id + seed + 4.3)) - 0.5) * 0.3;
  float rad = 0.17 + 0.13 * hash(id + seed + 8.1);
  float dd = length(f - at);
  float disk = smoothstep(rad, rad - 0.05, dd);
  float ring = smoothstep(0.04, 0.0, abs(dd - rad + 0.03)) * 0.2 + smoothstep(0.0, rad, dd) * 0.15;
  float pick = hash(id + seed + 2.9);
  vec3 col = pick < 0.45 ? vec3(1.0, 0.7, 0.32) : pick < 0.65 ? vec3(1.0, 0.3, 0.24) : pick < 0.82 ? vec3(0.42, 0.88, 0.5) : vec3(1.0, 0.92, 0.78);
  float breathe = 0.6 + 0.4 * sin(t * (0.25 + 0.35 * hash(id + seed + 6.6)) + h * 30.0);
  return over(o, col, step(0.5, h) * disk * (0.45 + ring) * breathe * amount);
}

// one glass bauble hanging from its hook: thread, ring, ridged cap, then the sphere with its pattern turning,
// shaded by a light at the upper left, the window and the little lights reflected, a warm glow through the glass
vec4 bauble(vec4 o, vec2 c, vec2 hook, float len, float R, float sway, float spin, vec3 col, float kind,
            float focus, float t, float seed) {
  float ca = cos(sway);
  float sa = sin(sway);
  vec2 q = mat2(ca, sa, -sa, ca) * (c - hook);
  float px = 1.5 / u_res.y;
  float capH = R * 0.26;
  vec2 sc = vec2(0.0, -len - capH * 0.75 - R);
  vec2 s = (q - sc) / R;
  float r2 = dot(s, s);
  vec3 haze = vec3(0.1, 0.05, 0.08);
  // a faint coloured glow around the glass
  float r = sqrt(r2);
  o = over(o, col, exp(-max(r - 1.0, 0.0) * 5.0) * step(1.0, r) * 0.12 * focus);
  // the thread
  float thread = smoothstep(px * (1.2 + (1.0 - focus) * 2.0), 0.0, abs(q.x)) * step(-len, q.y) * step(q.y, 0.0);
  o = over(o, mix(haze, vec3(0.85, 0.68, 0.36), 0.35 + 0.65 * focus), thread * 0.7);
  if (r2 < 1.1) {
    float z = sqrt(max(1.0 - r2, 0.0));
    vec3 n = vec3(s, z);
    vec3 L = normalize(vec3(-0.55, 0.65, 0.55));
    float dif = max(dot(n, L), 0.0);
    float fres = pow(1.0 - z, 2.5);
    float lon = atan(s.x, max(z, 0.001)) + spin;
    float lat = s.y;
    // its pattern: a gold band, gold meridians, snow dots, or plain with frost
    vec3 gold = vec3(1.0, 0.78, 0.36);
    float pat = 0.0;
    vec3 patCol = gold;
    if (kind < 0.5) {
      pat = smoothstep(0.075, 0.05, abs(lat - 0.07 * sin(lon * 6.0)));
      pat = max(pat, smoothstep(0.035, 0.02, abs(lat - 0.22)) + smoothstep(0.035, 0.02, abs(lat + 0.08)));
    } else if (kind < 1.5) {
      float m = abs(fract(lon * 0.954929) - 0.5);
      pat = smoothstep(0.12, 0.09, m) * smoothstep(0.98, 0.8, abs(lat));
    } else if (kind < 2.5) {
      vec2 dg = vec2(lon * 1.9, lat * 3.2);
      vec2 dc = fract(dg + vec2(0.5 * mod(floor(dg.y), 2.0), 0.0)) - 0.5;
      pat = smoothstep(0.2, 0.12, length(dc * vec2(1.0, 1.4)));
      patCol = vec3(0.95, 0.97, 1.0);
    } else {
      pat = smoothstep(0.55, 0.9, noise(vec2(lon * 5.0, lat * 7.0) + seed)) * smoothstep(0.1, -0.5, lat) * 0.6;
      patCol = vec3(0.9, 0.95, 1.0);
    }
    // glitter on the pattern
    vec2 gc = floor(vec2(lon * 14.0, lat * 22.0));
    float glit = step(0.9, hash(gc + seed)) * (0.5 + 0.5 * sin(t * 3.0 + hash(gc + seed + 3.0) * 40.0));
    vec3 body = col * (0.16 + 0.84 * dif);
    body += col * 0.75 * smoothstep(0.3, 1.0, dot(s, normalize(vec2(0.55, -0.7)))) * (1.0 - fres);
    vec3 metal = patCol * (0.3 + 0.9 * dif) + patCol * glit * 0.5;
    body = mix(body, metal, pat);
    // the warm room on its rim, the window behind the viewer, a candle low on the right
    body += vec3(1.0, 0.72, 0.42) * fres * 0.4;
    vec2 rf = 2.0 * z * s;
    float rz = 2.0 * z * z - 1.0;
    vec2 w = rf - vec2(-0.5, 0.56);
    float glint = 1.0 + 0.9 * exp(-pow(w.x + w.y - (fract(t * 0.045 + seed * 0.37) * 9.0 - 4.5), 2.0) * 6.0);
    float pane = smoothstep(0.24, 0.2, abs(w.x)) * smoothstep(0.27, 0.23, abs(w.y));
    float bars = max(smoothstep(0.03, 0.015, abs(w.x)), smoothstep(0.03, 0.015, abs(w.y)));
    float win = pane * (1.0 - bars) * step(0.0, rz + 0.3);
    body = mix(body, vec3(1.0, 0.97, 0.9), win * 0.8 * min(glint, 1.6) * 0.62);
    body += vec3(1.0, 0.55, 0.25) * pow(max(dot(normalize(vec3(rf, rz)), normalize(vec3(0.75, -0.45, 0.35))), 0.0), 40.0) * 0.6;
    vec2 lg = rf * 5.0 + vec2(seed, t * 0.05);
    vec2 lid = floor(lg);
    float tiny = step(0.8, hash(lid + 7.0)) * smoothstep(0.16, 0.0, length(fract(lg) - 0.5)) * fres;
    body += vec3(1.0, 0.8, 0.5) * tiny * 0.8;
    // far baubles sink into the haze, near ones are sharp
    body = mix(haze, body, 0.35 + 0.65 * focus);
    float aa = max(px / R * 1.2, (1.0 - focus) * 0.2);
    float cover = smoothstep(1.0, 1.0 - aa, r);
    o = over(o, body, cover * (0.5 + 0.45 * focus));
  }
  // the cap: a ridged golden cylinder, its ring above
  vec2 cq = q - vec2(0.0, -len - capH * 0.5);
  float capW = R * 0.24;
  float cap = smoothstep(px, 0.0, abs(cq.x) - capW) * smoothstep(px, 0.0, abs(cq.y) - capH * 0.5);
  float cyl = sqrt(max(1.0 - pow(cq.x / capW, 2.0), 0.0));
  float ridge = 0.75 + 0.25 * sin(cq.x / capW * 14.0);
  vec3 capCol = vec3(0.95, 0.75, 0.38) * (0.25 + 0.85 * cyl * ridge) + vec3(1.0, 0.95, 0.8) * pow(cyl, 12.0) * 0.4;
  capCol *= 0.8 + 0.3 * smoothstep(-capH * 0.5, capH * 0.5, cq.y);
  o = over(o, mix(haze, capCol, 0.35 + 0.65 * focus), cap * (0.55 + 0.45 * focus));
  float ring = smoothstep(px * 1.5, 0.0, abs(length(q - vec2(0.0, -len + R * 0.06)) - R * 0.07));
  o = over(o, mix(haze, vec3(0.9, 0.7, 0.32), 0.4 + 0.6 * focus), ring * 0.8);
  return o;
}

void main() {
  float t = mod(u_time, 1200.0);
  vec2 c = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  float hw = 0.5 * u_res.x / u_res.y;
  // the camera breathes
  c += vec2(0.003 * sin(t * 0.21), 0.002 * sin(t * 0.17));
  vec4 o = vec4(0.0);
  // velvet night: wine at the top, deep fir green below, a little clearer in the middle
  vec3 bg = mix(vec3(0.015, 0.06, 0.045), vec3(0.15, 0.03, 0.07), smoothstep(-0.55, 0.55, c.y));
  float outer = smoothstep(0.2, 1.0, length(c / vec2(max(hw, 0.3) + 0.15, 0.62)));
  o = over(o, bg, 0.5 + 0.35 * outer);
  // calm in the middle: the lights there are fainter
  float calm = mix(0.3, 1.0, smoothstep(0.15, 0.75, length(c / vec2(max(hw, 0.3), 0.5))));
  float low = smoothstep(0.1, -0.5, c.y);
  o = bokeh(o, c, 5.0, t, 1.0, 0.22 * calm * (0.6 + 0.6 * low));
  o = bokeh(o, c, 9.0, t * 1.3, 17.0, 0.18 * calm);
  o = bokeh(o, c * vec2(1.0, 1.0) + vec2(0.0, 0.3), 3.2, t * 0.7, 41.0, 0.16 * calm * (0.4 + 0.9 * low));
  // golden dust rising slowly
  vec2 dg = c * 75.0 + vec2(3.0 * sin(c.y * 3.0 + t * 0.1), -t * 0.9);
  vec2 did = floor(dg);
  float dh = hash(did + 5.0);
  float dust = step(0.985, dh) * smoothstep(0.3, 0.0, length(fract(dg) - 0.5)) * (0.5 + 0.5 * sin(t * 2.0 + dh * 60.0));
  o = over(o, vec3(1.0, 0.85, 0.55), dust * 0.55 * calm);
  // the baubles: big and sharp near the edges, small and hazy farther in; smaller on a phone
  float k = mix(0.7, 1.0, smoothstep(0.3, 0.8, hw));
  float wide = smoothstep(0.32, 0.5, hw);
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    float xf = i == 0 ? -0.86 : i == 1 ? -0.5 : i == 2 ? -0.14 : i == 3 ? 0.24 : i == 4 ? 0.56 : 0.9;
    float len = i == 0 ? 0.27 : i == 1 ? 0.14 : i == 2 ? 0.075 : i == 3 ? 0.11 : i == 4 ? 0.22 : 0.34;
    float R = (i == 0 ? 0.105 : i == 1 ? 0.058 : i == 2 ? 0.042 : i == 3 ? 0.05 : i == 4 ? 0.082 : 0.12) * k;
    float focus = i == 0 ? 1.0 : i == 1 ? 0.55 : i == 2 ? 0.35 : i == 3 ? 0.45 : i == 4 ? 0.8 : 1.0;
    vec3 col = i == 0 ? vec3(0.62, 0.05, 0.08) : i == 1 ? vec3(0.75, 0.52, 0.16) : i == 2 ? vec3(0.08, 0.4, 0.2)
             : i == 3 ? vec3(0.35, 0.45, 0.65) : i == 4 ? vec3(0.05, 0.32, 0.18) : vec3(0.06, 0.1, 0.32);
    float kind = i == 0 ? 0.0 : i == 1 ? 3.0 : i == 2 ? 1.0 : i == 3 ? 2.0 : i == 4 ? 0.0 : 1.0;
    float show = (i == 2 || i == 3) ? wide : 1.0;
    float x = xf * hw;
    vec2 hook = vec2(x, 0.465 + 0.01 * noise(vec2(x * 12.0, 3.0)));
    float sway = (0.035 + 0.02 * hash(vec2(fi, 2.0))) * sin(t * (0.55 + 0.25 * hash(vec2(fi, 3.0))) / sqrt(len + R) * 0.4 + fi * 1.7);
    float spin = t * (0.12 + 0.08 * hash(vec2(fi, 4.0))) * (mod(fi, 2.0) < 0.5 ? 1.0 : -1.0) + fi;
    if (show > 0.01) {
      vec4 b = bauble(vec4(0.0), c, hook, len, R, sway, spin, col, kind, focus, t, fi * 3.1 + 1.0);
      o = b * show + o * (1.0 - b.a * show);
    }
  }
  // the fir garland along the top: sprigs of needles hanging from a dark core, little lights twinkling in it
  float xr = c.x;
  float swag = 0.008 * (0.5 + 0.5 * cos(xr * 6.2832 / 0.42));
  if (c.y > 0.4) {
    float cover = smoothstep(0.468 - swag, 0.48 - swag, c.y + 0.008 * noise(vec2(xr * 40.0, 2.0)));
    float shade = 0.35;
    for (int row = 0; row < 2; row++) {
      float fr = float(row);
      float cell = 0.042;
      float cx0 = floor(xr / cell + fr * 0.5);
      for (int j = -1; j < 2; j++) {
        float id = cx0 + float(j);
        float seed = id * 1.37 + fr * 17.0;
        float ang = -1.5708 + (hash(vec2(seed, 1.0)) - 0.5) * 1.5;
        float L = (0.06 + 0.04 * hash(vec2(seed, 2.0))) * (1.0 - fr * 0.25);
        vec2 dir = vec2(cos(ang), sin(ang));
        vec2 r = c - vec2((id + 0.5 - fr * 0.5) * cell, 0.505 - fr * 0.018 - swag);
        float u = dot(r, dir);
        float v = dot(r, vec2(-dir.y, dir.x));
        float w = 0.019 * (1.0 - smoothstep(0.55 * L, L, u)) * step(-0.004, u);
        float lines = smoothstep(0.32, 0.12, abs(fract(u * 120.0 - abs(v) * 75.0 + seed) - 0.5));
        float body = smoothstep(w, w - 0.0025, abs(v)) * step(u, L) * mix(0.25, 1.0, lines);
        float stem = smoothstep(0.0014, 0.0, abs(v)) * step(0.0, u) * step(u, L * 0.9);
        float sp = max(body, stem * 0.8);
        if (sp > cover) {
          shade = mix(0.3, 1.0, u / L) * mix(0.6, 1.0, lines) * (0.75 + 0.25 * hash(vec2(seed, 5.0))) * (1.0 - fr * 0.3);
        }
        cover = max(cover, sp);
      }
    }
    vec3 firCol = mix(vec3(0.01, 0.04, 0.025), vec3(0.11, 0.3, 0.16), shade);
    o = over(o, firCol, cover * 0.96);
  }
  float bx = xr / 0.075;
  float bid = floor(bx);
  vec2 bp = vec2((fract(bx) - 0.5) * 0.075, c.y - (0.462 - swag + 0.012 * hash(vec2(bid, 9.0))));
  float bh = hash(vec2(bid, 4.0));
  vec3 bulb = bh < 0.5 ? vec3(1.0, 0.8, 0.45) : bh < 0.75 ? vec3(1.0, 0.35, 0.25) : vec3(0.55, 0.95, 0.6);
  float tw = 0.55 + 0.45 * sin(t * (0.6 + bh) + bh * 50.0);
  float bd = length(bp);
  o = over(o, bulb, (smoothstep(0.0045, 0.002, bd) + exp(-bd * 70.0) * 0.35) * tw);
  gl_FragColor = o;
}
