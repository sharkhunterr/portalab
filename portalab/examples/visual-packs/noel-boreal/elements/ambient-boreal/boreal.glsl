// Northern Christmas night — an ambience behind the whole portal. Portalab puts its common helpers first
// (u_res, u_time, hash, noise, fbm, over); the shader writes premultiplied colour: what is not lit stays
// see-through. Mostly transparent in the middle: the aurora and the moon at the top, the snowy village and the
// decorated fir along the bottom, the snow falling in three depths over everything — and presents: wrapped
// gifts floating down under little striped parachutes (far ones small and pale, near ones bigger), landing on
// the hills or the snow with a soft bounce, others gliding along the snowbank with a hop now and then, a pile
// of them under the fir. Cheap on phones: plain value noise (no 6-octave fbm), one cell per snow layer and per
// gift layer (each pixel looks at one gift at most), the sleigh and the gifts only drawn near themselves.

// a soft 2-octave noise: enough for edges and rays
float soft2(vec2 q) {
  return 0.65 * noise(q) + 0.35 * noise(q * 2.13 + 7.1);
}

// a five-pointed star's mask (the fir's star), r its outer radius
float starMask(vec2 q, float r) {
  float ang = atan(q.x, q.y);
  float spoke = 0.5 + 0.5 * cos(ang * 5.0);
  float reach = mix(r * 0.45, r, pow(spoke, 3.0));
  return smoothstep(reach, reach * 0.7, length(q));
}

// the distance from pt to the segment a–b (a parachute's cords)
float segment(vec2 pt, vec2 a, vec2 b) {
  vec2 pa = pt - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}

// a wrapped gift, q relative to its centre, s its half width: its paper in one of six colours, a ribbon
// crossing it, a lid a little wider, a bow on top, the moonlight from the top left; laid over col
vec4 drawGift(vec4 col, vec2 q, float s, float seed, float alpha) {
  vec3 paper = seed < 0.2 ? vec3(0.62, 0.08, 0.12) : seed < 0.4 ? vec3(0.06, 0.42, 0.27) : seed < 0.58 ? vec3(0.13, 0.25, 0.62)
    : seed < 0.74 ? vec3(0.8, 0.58, 0.17) : seed < 0.88 ? vec3(0.4, 0.2, 0.56) : vec3(0.82, 0.88, 0.95);
  vec3 ribbon = seed >= 0.58 && seed < 0.74 ? vec3(0.66, 0.08, 0.12) : seed >= 0.88 ? vec3(0.7, 0.1, 0.14)
    : fract(seed * 7.0) > 0.5 ? vec3(1.0, 0.82, 0.4) : vec3(0.96, 0.93, 0.86);
  float hb = s * 0.85;
  float soft = s * 0.12;
  vec2 bq = abs(q) - vec2(s, hb);
  float box = smoothstep(soft, 0.0, max(bq.x, bq.y));
  vec2 lq = abs(q - vec2(0.0, hb * 0.78)) - vec2(s * 1.1, hb * 0.24);
  float lid = smoothstep(soft, 0.0, max(lq.x, lq.y));
  float body = max(box, lid);
  vec3 tint = paper * (0.72 + 0.4 * smoothstep(s, -s, q.x + q.y * 0.3));
  tint *= 1.0 - 0.1 * step(0.5, fract((q.x + q.y) / (s * 0.55))) * step(0.5, fract(seed * 13.0));
  tint *= 1.0 - 0.3 * step(abs(q.y - hb * 0.53), s * 0.05) * step(abs(q.x), s * 1.1);
  float rib = max(step(abs(q.x), s * 0.17), step(abs(q.y - hb * 0.05), s * 0.15) * step(q.y, hb * 0.5));
  tint = mix(tint, ribbon * (0.82 + 0.3 * smoothstep(s * 0.2, -s * 0.2, q.x)), rib);
  tint += vec3(0.9, 0.95, 1.0) * 0.18 * smoothstep(s * 0.15, 0.0, abs(q.y - hb * 1.02)) * step(abs(q.x), s * 1.1);
  col = over(col, tint, body * alpha);
  vec2 bw = vec2(abs(q.x), q.y - hb * 1.04);
  float loop = length((bw - vec2(s * 0.36, s * 0.2)) / vec2(s * 0.38, s * 0.24));
  float knot = smoothstep(s * 0.16, s * 0.08, length(q - vec2(0.0, hb * 1.08)));
  col = over(col, ribbon * (0.75 + 0.35 * smoothstep(1.0, 0.3, loop)), max(smoothstep(1.0, 0.75, loop), knot) * alpha);
  return col;
}

// a parachute over a falling gift (q relative to the gift, s its half width), sinking and fading once landed
vec4 drawChute(vec4 col, vec2 q, float s, float seed, float open, float alpha) {
  float cy = s * (1.2 + 2.3 * open);
  vec2 cq = (q - vec2(0.0, cy)) / vec2(s * 2.3, s * 1.45 * (0.4 + 0.6 * open));
  float wave = 0.14 * cos(cq.x * 7.85) - 0.08;
  float dome = smoothstep(1.0, 0.9, length(cq)) * smoothstep(wave - 0.06, wave + 0.04, cq.y);
  vec3 cloth = mix(vec3(0.94, 0.92, 0.88), seed < 0.5 ? vec3(0.72, 0.1, 0.14) : vec3(0.1, 0.45, 0.3), step(0.5, fract(cq.x * 1.5 + 0.25)));
  cloth *= 0.7 + 0.35 * smoothstep(-0.2, 0.9, cq.y) + 0.12 * smoothstep(0.5, -0.8, cq.x);
  float cords = min(segment(q, vec2(-s * 2.2, cy), vec2(-s * 0.85, s * 0.85)), segment(q, vec2(s * 2.2, cy), vec2(s * 0.85, s * 0.85)));
  cords = min(cords, segment(q, vec2(0.0, cy - s * 0.1), vec2(0.0, s * 1.0)));
  col = over(col, vec3(0.78, 0.82, 0.88), smoothstep(s * 0.09, s * 0.03, cords) * 0.75 * alpha * open);
  col = over(col, cloth, dome * alpha * smoothstep(0.0, 0.25, open));
  return col;
}

// one layer of gifts under parachutes: the screen in columns, at most one gift per column at a time, each
// floating down, swaying, landing on its ground with a bounce, resting a few seconds, then fading
vec4 chuteLayer(vec4 col, vec2 c, float tm, float layer, float alpha) {
  float colW = mix(0.17, 0.26, layer);
  float s = mix(0.0085, 0.0145, layer);
  float id = floor(c.x / colW);
  float h1 = hash(vec2(id, 31.0 + layer * 7.0));
  float period = mix(30.0, 20.0, layer) * (0.8 + 0.4 * h1);
  float ph = tm / period + h1 * 7.0;
  float cyc = floor(ph);
  float u = fract(ph);
  if (hash(vec2(id + layer * 50.0, cyc)) < 0.45) return col;
  float seed = hash(vec2(id * 1.3 + layer, cyc + 2.0));
  float x0 = (id + 0.5 + (seed - 0.5) * 0.35) * colW;
  float land = layer > 0.5 ? 0.05 + 0.012 * noise(vec2(x0 * 5.0, 3.0)) + s * 0.8
    : 0.121 + 0.03 * soft2(vec2(x0 * 2.2, 1.0)) + 0.015 * sin(x0 * 1.4 + 1.0) + s * 0.7;
  float fallU = clamp(u / 0.7, 0.0, 1.0);
  float after = max(u - 0.7, 0.0) * period;
  float landed = step(0.7, u);
  float y = mix(1.1, land, fallU) + landed * abs(sin(after * 4.5)) * 0.022 * exp(-after * 2.4);
  float sway = sin(tm * 0.7 + seed * 20.0) * 0.012 * (1.0 - smoothstep(0.62, 0.7, u));
  vec2 q = c - vec2(x0 + sway, y);
  if (abs(q.x) > s * 3.0 || q.y < -s * 1.4 || q.y > s * 5.4) return col;
  float tilt = -sway * 6.0;
  q = mat2(cos(tilt), -sin(tilt), sin(tilt), cos(tilt)) * q;
  float fade = smoothstep(1.0, 0.93, u) * alpha;
  float open = 1.0 - smoothstep(0.0, 1.2, after);
  col = drawChute(col, q, s, seed, open, fade);
  return drawGift(col, q, s, seed, fade);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_res;
  float aspect = u_res.x / u_res.y;
  vec2 c = vec2(uv.x * aspect, uv.y);
  float tm = u_time;
  vec4 col = vec4(0.0);

  // the night sky, deepening toward the top only (the middle stays the portal's own)
  vec3 night = mix(vec3(0.03, 0.07, 0.14), vec3(0.01, 0.03, 0.09), uv.y);
  col = over(col, night, 0.6 * smoothstep(0.42, 1.0, uv.y));

  // stars, twinkling, each its own pace
  vec2 sg = c * 120.0;
  vec2 sid = floor(sg);
  float sh = hash(sid);
  vec2 sof = vec2(hash(sid + 3.1), hash(sid + 7.7)) - 0.5;
  float star = step(0.986, sh) * smoothstep(0.28, 0.0, length(fract(sg) - 0.5 - sof * 0.4));
  float twinkle = 0.45 + 0.55 * sin(tm * (0.8 + 2.2 * hash(sid + 1.3)) + sh * 60.0);
  col = over(col, mix(vec3(0.85, 0.92, 1.0), vec3(1.0, 0.9, 0.7), step(0.996, sh)), star * twinkle * smoothstep(0.5, 0.85, uv.y));

  // two aurora ribbons: a rippling lower edge, rays rising from it, green turning to violet as they climb
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    float x = c.x * (0.75 + 0.35 * fk) + fk * 2.7 + tm * 0.012;
    float base = 0.76 + 0.07 * fk + 0.06 * sin(x * 1.7 + tm * 0.08 + fk * 2.0) + 0.07 * (soft2(vec2(x * 1.1, tm * 0.04 + fk * 5.0)) - 0.5);
    float h = uv.y - base;
    float rays = 0.35 + 0.65 * noise(vec2(x * 15.0 + 2.0 * noise(vec2(x * 2.5, tm * 0.07)), tm * 0.11 + fk * 9.0));
    float curtain = smoothstep(-0.012, 0.018, h) * exp(-max(h, 0.0) * (6.0 + 3.0 * fk)) * rays;
    vec3 green = vec3(0.22, 0.95, 0.62);
    vec3 crown = mix(vec3(0.45, 0.4, 1.0), vec3(0.85, 0.35, 0.75), fk);
    vec3 tint = mix(green, crown, smoothstep(0.015, 0.16, h));
    float hem = exp(-abs(h) * 140.0) * rays;
    col = over(col, tint, (curtain * (0.36 - 0.12 * fk) + hem * 0.18) * smoothstep(0.52, 0.72, uv.y));
  }

  // the moon, high on the right, its warm halo
  vec2 moon = vec2(aspect * 0.8, 0.84);
  float md = length(c - moon);
  float mr = 0.042;
  col = over(col, vec3(1.0, 0.9, 0.7), exp(-max(md - mr, 0.0) * 18.0) * 0.22);
  float craters = 0.88 + 0.12 * soft2((c - moon) * 60.0);
  col = over(col, vec3(1.0, 0.97, 0.88) * craters, smoothstep(mr, mr - 0.003, md));

  // now and then a sleigh and its reindeer cross in front of the moon, a trail of gold dust behind
  float period = 42.0;
  float phase = mod(tm + 30.0, period);
  float run = 12.0;
  if (phase < run) {
    float s = phase / run;
    float sx = mix(aspect + 0.25, -0.35, s);
    float slope = 0.06 / max(aspect, 0.6);
    vec2 sp = vec2(sx, moon.y - 0.004 + slope * (sx - moon.x) + 0.004 * sin(tm * 3.0));
    // the gold dust it leaves (to its right, the way it came)
    float behind = c.x - sp.x;
    float pathY = moon.y - 0.004 + slope * (c.x - moon.x);
    vec2 dg = c * 260.0;
    float dust = step(0.6, hash(floor(dg) + floor(tm * 8.0))) * smoothstep(0.45, 0.0, length(fract(dg) - 0.5));
    float trail = step(0.0, behind) * exp(-behind * 7.0) * exp(-abs(c.y - pathY - 0.003) * 160.0);
    col = over(col, vec3(1.0, 0.85, 0.45), trail * (0.25 + 0.75 * dust) * 0.8);
    if (abs(c.x - sp.x + 0.08) < 0.14 && abs(c.y - sp.y) < 0.045) {
      vec2 lq = (c - sp) / 0.009;
      float sil = 0.0;
      // the sleigh: its body, its raised back, Santa, a curled runner
      vec2 bq = abs(lq - vec2(0.2, 0.25)) - vec2(1.0, 0.45);
      sil = max(sil, step(max(bq.x, bq.y), 0.0));
      vec2 rq = abs(lq - vec2(1.0, 0.75)) - vec2(0.25, 0.55);
      sil = max(sil, step(max(rq.x, rq.y), 0.0));
      sil = max(sil, step(length(lq - vec2(0.45, 1.15)), 0.32));
      vec2 sack = (lq - vec2(-0.25, 0.85)) / vec2(0.45, 0.4);
      sil = max(sil, step(length(sack), 1.0));
      sil = max(sil, step(abs(lq.y + 0.45), 0.09) * step(-1.3, lq.x) * step(lq.x, 1.3));
      sil = max(sil, step(abs(length(lq - vec2(-1.3, -0.15)) - 0.3), 0.09) * step(lq.x, -1.3));
      // the reins and three reindeer, bobbing as they run
      sil = max(sil, step(abs(lq.y - 0.2 - 0.06 * (lq.x + 1.0)), 0.05) * step(-7.6, lq.x) * step(lq.x, -0.8));
      for (int r = 0; r < 3; r++) {
        float fr = float(r);
        float rx = -2.6 - 2.3 * fr;
        float bob = 0.18 * sin(tm * 9.0 + fr * 1.7);
        vec2 rb = (lq - vec2(rx, 0.35 + bob)) / vec2(0.85, 0.36);
        sil = max(sil, step(length(rb), 1.0));
        sil = max(sil, step(length(lq - vec2(rx - 0.95, 0.85 + bob)), 0.24));
        sil = max(sil, step(abs(lq.x - rx + 0.7 + 0.25 * (lq.y - 0.5 - bob)), 0.1) * step(0.35 + bob, lq.y) * step(lq.y, 0.85 + bob));
        sil = max(sil, step(abs(lq.x - rx + 0.9 - 0.3 * (lq.y - 1.0 - bob)), 0.07) * step(1.0 + bob, lq.y) * step(lq.y, 1.5 + bob));
        float stride = 0.35 * sin(tm * 9.0 + fr * 1.7);
        sil = max(sil, step(abs(lq.x - rx + 0.5 - stride * (lq.y - 0.35 - bob)), 0.08) * step(-0.45 + bob, lq.y) * step(lq.y, 0.35 + bob));
        sil = max(sil, step(abs(lq.x - rx - 0.5 + stride * (lq.y - 0.35 - bob)), 0.08) * step(-0.45 + bob, lq.y) * step(lq.y, 0.35 + bob));
      }
      // Rudolph's nose, the only colour in the silhouette
      float nose = smoothstep(0.22, 0.0, length(lq - vec2(-7.55, 0.85 + 0.18 * sin(tm * 9.0 + 3.4))));
      col = over(col, vec3(0.02, 0.03, 0.07), sil * 0.95);
      col = over(col, vec3(1.0, 0.3, 0.25), nose);
    }
  }

  // far snowy hills, pale with moonlight, tiny lights of farms scattered on them
  float hill = 0.125 + 0.03 * soft2(vec2(c.x * 2.2, 1.0)) + 0.015 * sin(c.x * 1.4 + 1.0);
  float onHill = smoothstep(hill + 0.002, hill - 0.002, uv.y);
  vec3 hillCol = mix(vec3(0.07, 0.1, 0.18), vec3(0.42, 0.5, 0.66), smoothstep(hill - 0.05, hill, uv.y));
  col = over(col, hillCol, onHill * 0.75);
  vec2 fg = vec2(c.x * 70.0, 0.0);
  float fid = floor(fg.x);
  float farm = step(0.82, hash(vec2(fid, 4.0)));
  vec2 fpos = vec2((fid + 0.5) / 70.0, hill - 0.012 - 0.02 * hash(vec2(fid, 5.0)));
  float flick = 0.7 + 0.3 * sin(tm * (2.0 + 3.0 * hash(vec2(fid, 6.0))) + fid);
  col = over(col, vec3(1.0, 0.7, 0.35), farm * exp(-length((c - fpos) * vec2(1.0, 1.4)) * 900.0) * 1.6 * flick);
  // far gifts under parachutes, small and pale in the haze, coming down onto the hills
  col = chuteLayer(col, c, tm, 0.0, 0.62);

  // the village: a snowbank, houses with snowy roofs, warm windows flickering, now and then a light going out
  float ground = 0.05 + 0.012 * noise(vec2(c.x * 5.0, 3.0));
  float cellW = 0.085;
  float hx = c.x / cellW;
  float hid = floor(hx);
  float hf = fract(hx);
  float present = step(0.3, hash(vec2(hid, 2.0)));
  float hw = 0.5 + 0.3 * hash(vec2(hid, 3.0));
  float hh = 0.03 + 0.03 * hash(vec2(hid, 8.0));
  float spire = step(0.9, hash(vec2(hid, 9.0)));
  hh += spire * 0.02;
  float lx = (hf - 0.5) / hw;
  float wallTop = ground + hh;
  float roofH = (0.5 - abs(lx)) * hw * cellW * mix(0.7, 2.6, spire);
  float inWall = step(abs(lx), 0.5) * step(uv.y, wallTop) * step(ground - 0.02, uv.y);
  float inRoof = step(abs(lx), 0.56) * step(wallTop, uv.y) * step(uv.y, wallTop + roofH + 0.002);
  float chim = step(abs(lx - 0.25), 0.06) * step(uv.y, wallTop + 0.022) * step(wallTop, uv.y) * (1.0 - spire);
  col = over(col, vec3(0.05, 0.06, 0.11), (inWall + chim) * present);
  float snowRoof = inRoof * smoothstep(-0.006, 0.0, uv.y - (wallTop + roofH - 0.006));
  col = over(col, vec3(0.06, 0.07, 0.12), inRoof * present);
  col = over(col, vec3(0.78, 0.85, 0.96), snowRoof * present * 0.95);
  col = over(col, vec3(0.72, 0.8, 0.93), inRoof * present * smoothstep(0.004, 0.0, abs(uv.y - wallTop - 0.002)));
  float ly = (uv.y - ground) / hh;
  float wcol = floor(lx * 2.0 + 1.0);
  float wrow = floor(ly * 2.0);
  float wx = abs(fract(lx * 2.0 + 1.0) - 0.5);
  float wy = abs(fract(ly * 2.0) - 0.55);
  float lit = step(0.35, hash(vec2(hid * 3.0 + wcol, wrow + 11.0)));
  lit *= step(0.08, fract(tm * 0.013 + hash(vec2(hid + wcol, wrow))));
  float glow = 0.8 + 0.2 * sin(tm * (3.0 + 4.0 * hash(vec2(hid, wcol + 4.0))) + hid);
  float window = step(wx, 0.17) * step(wy, 0.2) * inWall * present * lit * step(ly, 0.95) * step(0.1, ly);
  col = over(col, vec3(1.0, 0.72, 0.36) * glow, window);
  // the round window of the chapel's spire
  float peak = 0.5 * hw * cellW * 2.6;
  float rose = spire * present * smoothstep(0.0075, 0.005, length(vec2(lx * hw * cellW, uv.y - wallTop - peak * 0.3)));
  col = over(col, vec3(1.0, 0.8, 0.45), rose * glow);
  // the village's warm light on the snow
  col = over(col, vec3(1.0, 0.65, 0.3), 0.05 * exp(-max(uv.y - ground, 0.0) * 30.0) * smoothstep(ground + 0.004, ground, uv.y - 0.03));
  float bank = smoothstep(ground + 0.002, ground - 0.002, uv.y);
  col = over(col, mix(vec3(0.2, 0.25, 0.36), vec3(0.5, 0.57, 0.7), smoothstep(ground - 0.03, ground, uv.y)), bank * 0.88);

  // gifts gliding right to left along the snowbank, a little hop now and then, their shadow on the snow
  float glideS = 0.0125;
  float glideX = c.x + tm * 0.028;
  float gid = floor(glideX / 0.34);
  if (hash(vec2(gid, 77.0)) > 0.4) {
    float gx = (gid + 0.5 + (hash(vec2(gid, 78.0)) - 0.5) * 0.4) * 0.34 - tm * 0.028;
    float gGround = 0.05 + 0.012 * noise(vec2(gx * 5.0, 3.0));
    float hop = pow(max(sin(tm * 0.9 + gid * 2.7), 0.0), 14.0) * 0.02;
    vec2 gq = c - vec2(gx, gGround + glideS * 0.8 + hop);
    if (abs(gq.x) < glideS * 2.0 && gq.y > -glideS * 2.5 - hop && gq.y < glideS * 2.2) {
      col = over(col, vec3(0.05, 0.08, 0.15), smoothstep(1.0, 0.6, length((gq + vec2(0.0, glideS * 0.85 + hop)) / vec2(glideS * 1.3, glideS * 0.25))) * 0.35);
      float lean = -0.06 * sin(tm * 2.0 + gid);
      gq = mat2(cos(lean), -sin(lean), sin(lean), cos(lean)) * gq;
      col = drawGift(col, gq, glideS, hash(vec2(gid, 5.0)), 0.95);
    }
  }
  // near gifts under parachutes, landing in the snow in front of the houses
  col = chuteLayer(col, c, tm, 1.0, 0.92);

  // the great decorated fir, on the left: drooping tiers dusted with snow, its lights, its gold star
  float ts = clamp(aspect * 0.75, 0.6, 1.0);
  float tx = min(0.2, aspect * 0.2);
  float tBase = 0.045;
  float tTop = tBase + 0.315 * ts;
  float dx = (c.x - tx) / ts;
  float inTree = 0.0;
  float snowTree = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float y0 = mix(tBase + 0.02 * ts, tTop - 0.1 * ts, fi / 3.0);
    float y1 = y0 + mix(0.13, 0.1, fi / 3.0) * ts;
    float hw0 = mix(0.11, 0.05, fi / 3.0);
    float k = clamp((y1 - uv.y) / (y1 - y0), 0.0, 1.0);
    float spanW = hw0 * k + 0.004 * (noise(vec2(uv.y * 160.0, fi)) - 0.5);
    float sag = 0.018 * ts * (abs(dx) / hw0) * (abs(dx) / hw0);
    float tier = step(abs(dx), spanW) * step(y0 - sag, uv.y) * step(uv.y, y1);
    inTree = max(inTree, tier);
    snowTree = max(snowTree, tier * smoothstep(0.012, 0.0, spanW - abs(dx)) * step(0.0, dx) * (0.6 + 0.4 * noise(vec2(uv.y * 300.0, fi))));
    snowTree = max(snowTree, tier * smoothstep(0.008, 0.0, uv.y - (y0 - sag)) * 0.8);
  }
  float trunk = step(abs(dx), 0.012) * step(uv.y, tBase + 0.03) * step(tBase - 0.02, uv.y);
  vec3 fir = mix(vec3(0.02, 0.12, 0.08), vec3(0.04, 0.2, 0.12), smoothstep(-0.08, 0.08, dx));
  col = over(col, vec3(0.06, 0.04, 0.03), trunk);
  col = over(col, fir, inTree);
  col = over(col, vec3(0.8, 0.88, 0.98), snowTree * inTree * 0.85);
  // its lights: scattered bulbs, each blinking slowly in its own colour
  vec2 lg = vec2(dx, uv.y / ts) * 55.0;
  vec2 lid = floor(lg);
  float lh = hash(lid + 21.0);
  vec2 lo = vec2(hash(lid + 5.0), hash(lid + 6.0)) - 0.5;
  float bulb = step(0.45, lh) * inTree * smoothstep(0.22, 0.0, length(fract(lg) - 0.5 - lo * 0.5));
  vec3 bulbCol = lh > 0.8 ? vec3(1.0, 0.82, 0.4) : lh > 0.65 ? vec3(1.0, 0.95, 0.85) : lh > 0.55 ? vec3(0.95, 0.25, 0.25) : vec3(0.5, 0.8, 1.0);
  float blink = 0.35 + 0.65 * smoothstep(-0.3, 0.6, sin(tm * (0.9 + lh * 1.6) + lh * 40.0));
  col = over(col, bulbCol, bulb * blink);
  vec2 sq = (c - vec2(tx, tTop + 0.012 * ts)) / ts;
  float pulse = 0.8 + 0.2 * sin(tm * 1.3);
  col = over(col, vec3(1.0, 0.8, 0.4), exp(-length(sq) * 38.0) * 0.45 * pulse);
  col = over(col, vec3(1.0, 0.85, 0.45), (exp(-abs(sq.x) * 900.0) * exp(-abs(sq.y) * 40.0) + exp(-abs(sq.y) * 900.0) * exp(-abs(sq.x) * 40.0)) * 0.5 * pulse);
  col = over(col, vec3(1.0, 0.86, 0.45), starMask(sq, 0.02));
  // the pile of presents under the fir
  if (abs(c.x - tx) < 0.16 * ts && uv.y < tBase + 0.06) {
    col = drawGift(col, (c - vec2(tx + 0.085 * ts, tBase + 0.0105 * ts)) , 0.0125 * ts, 0.5, 1.0);
    col = drawGift(col, (c - vec2(tx - 0.06 * ts, tBase + 0.014 * ts)), 0.0165 * ts, 0.1, 1.0);
    col = drawGift(col, (c - vec2(tx + 0.045 * ts, tBase + 0.0145 * ts)), 0.017 * ts, 0.8, 1.0);
    col = drawGift(col, (c - vec2(tx - 0.098 * ts, tBase + 0.009 * ts)), 0.0105 * ts, 0.65, 1.0);
  }

  // the snow, in three depths: far flakes small, dense and slow; near ones big, soft and quick
  for (int l = 0; l < 3; l++) {
    float fl = float(l);
    float sc = mix(30.0, 8.0, fl * 0.5);
    float fall = mix(0.025, 0.11, fl * 0.5);
    vec2 q = c * sc + vec2(0.0, tm * fall * sc);
    q.x += 0.35 * sin(q.y * 0.6 + tm * 0.5 + fl * 2.0);
    vec2 qid = floor(q);
    vec2 qf = fract(q) - 0.5;
    float qh = hash(qid + fl * 17.0);
    vec2 qo = (vec2(hash(qid + 3.7 + fl), hash(qid + 9.1 + fl)) - 0.5) * 0.55;
    float rad = mix(0.0016, 0.0055, fl * 0.5) * sc;
    float flake = smoothstep(rad, rad * mix(0.2, 0.05, fl * 0.5), length(qf - qo)) * step(mix(0.45, 0.72, fl * 0.5), qh);
    col = over(col, vec3(0.92, 0.96, 1.0), flake * mix(0.45, 0.7, fl * 0.5));
  }

  gl_FragColor = col;
}
