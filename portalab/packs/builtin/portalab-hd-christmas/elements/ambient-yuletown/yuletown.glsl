// Portalab — ambient/yuletown: a snowy old-town street at dusk, seen down its middle — plastered houses with
// lit windows and shop fronts under striped awnings, lanterns along the pavements, strings of lights across the
// street, the big tree of the square far away, snow falling in three depths (HD)

// a layer of falling flakes: one flake at most per cell, drifting as it falls
vec4 snowfall(vec4 o, vec2 c, float scale, float speed, float size, float t, float seed, float amount) {
  vec2 g = c * scale + vec2(0.0, t * speed);
  float col = floor(g.x);
  g.x += 0.35 * sin(g.y * 0.6 + hash(vec2(col, seed)) * 6.28 + t * 0.4);
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  float h = hash(id + seed);
  vec2 at = (vec2(hash(id + seed + 1.3), hash(id + seed + 2.7)) - 0.5) * 0.5;
  float d = length(f - at);
  float flake = smoothstep(size, size * 0.25, d) * step(0.6, h);
  return over(o, vec3(0.88, 0.92, 1.0), flake * amount);
}

// the plaster of a house, one tone per house
vec3 plaster(float h) {
  return h < 0.17 ? vec3(0.7, 0.55, 0.36) : h < 0.34 ? vec3(0.62, 0.38, 0.4) : h < 0.5 ? vec3(0.66, 0.64, 0.56)
       : h < 0.67 ? vec3(0.38, 0.48, 0.58) : h < 0.84 ? vec3(0.42, 0.55, 0.45) : vec3(0.58, 0.36, 0.26);
}

void main() {
  float t = mod(u_time, 1200.0);
  vec2 c = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  float hw = 0.5 * u_res.x / u_res.y;
  float px = 1.0 / u_res.y;
  c += vec2(0.002 * sin(t * 0.19), 0.0015 * sin(t * 0.13));
  vec2 vp = vec2(0.0, -0.07);
  vec2 s = c - vp;
  float h = 0.3;                                   // the eye above the snow
  float W = 0.42 + 0.38 * clamp(hw, 0.2, 0.9);     // half the street's width
  float zEnd = 14.0;                               // the square at its end
  float Ls = 1.7;                                  // between two lanterns
  vec3 haze = vec3(0.12, 0.12, 0.25);
  vec3 warm = vec3(1.0, 0.68, 0.34);

  // the dusk sky: rose low, deep blue up high, a few stars
  float sy = max(s.y, 0.0);
  vec3 col = mix(vec3(0.3, 0.19, 0.32), vec3(0.03, 0.05, 0.14), smoothstep(0.0, 0.5, sy));
  col = mix(col, vec3(0.2, 0.28, 0.45), exp(-sy * 9.0) * 0.35);
  vec2 sg = c * 140.0;
  float sh = hash(floor(sg));
  col += vec3(1.0, 0.95, 0.85) * step(0.994, sh) * smoothstep(0.4, 0.0, length(fract(sg) - 0.5))
       * smoothstep(0.15, 0.4, s.y) * (0.6 + 0.4 * sin(t * 1.5 + sh * 50.0));
  float alpha = 0.72;
  float depth = 0.0;

  float side = s.x < 0.0 ? -1.0 : 1.0;
  float ax = max(abs(s.x), 1e-4);
  float zw = W / ax;
  float zg = s.y < 0.0 ? h / -s.y : 1e4;
  float sideOff = side > 0.0 ? 0.37 : 0.0;
  float lampOff = side > 0.0 ? 0.55 : 1.3;
  float Bw = 1.05;

  if (zg < zw && zg < zEnd) {
    // the snowy street: two sledge ruts, the pavements, warm pools under the lanterns and by the shops
    float X = s.x * zg;
    float pw = zg * px * 1.5;
    float n = noise(vec2(X * 9.0, zg * 2.5));
    vec3 snow = mix(vec3(0.27, 0.3, 0.44), vec3(0.38, 0.42, 0.56), n);
    float rut = smoothstep(0.05 + pw, 0.02, abs(abs(X) - 0.16 - 0.01 * sin(zg * 1.3))) * (0.6 + 0.4 * noise(vec2(X * 30.0, zg * 6.0)));
    snow = mix(snow, vec3(0.2, 0.22, 0.34), rut * 0.6);
    float pave = smoothstep(W - 0.24, W - 0.24 + pw, abs(X));
    snow = mix(snow, vec3(0.46, 0.5, 0.64), pave * 0.6);
    snow = mix(snow, vec3(0.18, 0.18, 0.28), smoothstep(0.012 + pw, 0.0, abs(abs(X) - (W - 0.24))) * 0.5);
    float sideX = X < 0.0 ? -1.0 : 1.0;
    float dzL = mod(zg - 1.3, Ls) - 0.5 * Ls;
    float dzR = mod(zg - 0.55, Ls) - 0.5 * Ls;
    float pool = exp(-((X + W - 0.15) * (X + W - 0.15) + dzL * dzL) * 6.0)
               + exp(-((X - W + 0.15) * (X - W + 0.15) + dzR * dzR) * 6.0);
    float zz = zg + (sideX > 0.0 ? 0.37 : 0.0);
    float u = mod(zz, Bw);
    float shop = smoothstep(0.1, 0.16, u) * smoothstep(0.66, 0.6, u) * exp(-(W - abs(X)) * 10.0);
    snow += warm * (pool * 0.55 + shop * 0.35);
    vec2 sg2 = vec2(X * 260.0, zg * 260.0);
    float sp = step(0.997, hash(floor(sg2) + floor(t * 2.0))) * smoothstep(0.5, 0.1, length(fract(sg2) - 0.5)) * smoothstep(2.5, 0.8, zg);
    snow += vec3(0.8, 0.85, 1.0) * sp * (0.3 + pool);
    col = snow * 0.72;
    alpha = 0.9;
    depth = zg;
  } else if (zw < zEnd) {
    float Yw = s.y * zw + h;
    float zz = zw + sideOff;
    float b = floor(zz / Bw);
    float u = zz - b * Bw;
    float hb = hash(vec2(b, side + 3.0));
    float H = 0.95 + 0.6 * hb;
    float pw = zw * px * 1.5;
    float gable = step(0.45, hash(vec2(b, side + 17.0)));
    float Htop = H + gable * 0.34 * max(0.0, 1.0 - abs(u - 0.5 * Bw) / (0.5 * Bw - 0.04));
    float cap = Htop + 0.022 + 0.01 * noise(vec2(zz * 30.0, b));
    if (Yw < cap) {
      vec3 wall = plaster(hash(vec2(b, side + 7.0))) * (0.85 + 0.15 * noise(vec2(zz * 12.0, Yw * 12.0)));
      // the light of the lanterns on the wall, a cool dusk everywhere else
      float dz = mod(zw - lampOff, Ls) - 0.5 * Ls;
      float lamp = exp(-(dz * dz + (Yw - 0.62) * (Yw - 0.62) + 0.02) * 7.0);
      vec3 c3 = wall * (0.17 + 0.1 * smoothstep(0.0, 1.5, Yw)) + wall * warm * lamp * 0.75;
      // the joint between two houses
      c3 *= 1.0 - 0.5 * smoothstep(0.02 + pw, 0.0, min(u, Bw - u));
      // the cornice and its snow
      c3 = mix(c3, c3 * 0.55, smoothstep(H - 0.05, H - 0.05 + pw, Yw) * (1.0 - gable));
      vec2 att = vec2(u - 0.5 * Bw, Yw - H - 0.1);
      float attic = gable * smoothstep(0.04 + pw, 0.04, length(att));
      float atticOn = step(0.4, hash(vec2(b, side + 23.0)));
      c3 = mix(c3, mix(vec3(0.05, 0.06, 0.12), warm * 0.45, atticOn) * (1.0 - 0.6 * smoothstep(pw, 0.0, min(abs(att.x), abs(att.y)))), attic);
      if (Yw > Htop) c3 = vec3(0.62, 0.68, 0.84) * (0.75 + 0.25 * noise(vec2(zz * 40.0, 1.0))) + warm * lamp * 0.2;
      // the ground floor: a stone base, a shop window, its door, a striped awning
      float base = step(Yw, 0.06);
      c3 = mix(c3, vec3(0.12, 0.11, 0.14), base);
      float sw = smoothstep(0.12, 0.12 + pw, u) * smoothstep(0.62, 0.62 - pw, u) * smoothstep(0.07, 0.07 + pw, Yw) * smoothstep(0.29, 0.29 - pw, Yw);
      float shopOn = step(0.15, hash(vec2(b, side + 11.0)));
      float shelf = smoothstep(0.3, 0.0, abs(fract(Yw * 14.0) - 0.5) - 0.3);
      vec2 gid = floor(vec2(u * 28.0, Yw * 28.0));
      float goods = step(0.55, hash(gid + b)) * smoothstep(0.45, 0.2, length(fract(vec2(u * 28.0, Yw * 28.0)) - 0.5));
      vec3 goodsCol = 0.5 + 0.5 * cos(6.2832 * (hash(gid + b + 3.0) + vec3(0.0, 0.33, 0.67)));
      vec3 inside = warm * (0.4 + 0.2 * smoothstep(0.07, 0.29, Yw)) * (0.85 + 0.15 * shelf);
      inside = mix(inside, goodsCol * 0.6 + warm * 0.15, goods * 0.5);
      c3 = mix(c3, mix(vec3(0.08, 0.07, 0.1), inside, shopOn), sw);
      float frame = sw * smoothstep(pw * 1.5, 0.0, abs(u - 0.37)) ;
      c3 = mix(c3, vec3(0.1, 0.06, 0.05), frame);
      float door = smoothstep(0.72, 0.72 + pw, u) * smoothstep(0.86, 0.86 - pw, u) * step(Yw, 0.27);
      c3 = mix(c3, vec3(0.16, 0.06, 0.05) * (0.7 + 0.6 * lamp), door);
      vec2 wr = vec2((u - 0.79) * 1.0, Yw - 0.18);
      float wreath = smoothstep(0.012 + pw, 0.0, abs(length(wr) - 0.028));
      c3 = mix(c3, vec3(0.06, 0.22, 0.1), wreath * door);
      c3 = mix(c3, vec3(0.7, 0.08, 0.08), smoothstep(0.012, 0.0, length(wr - vec2(0.0, -0.028))) * door);
      float awn = smoothstep(0.08, 0.08 + pw, u) * smoothstep(0.66, 0.66 - pw, u) * step(0.31, Yw) * step(Yw, 0.37);
      float stripe = step(0.5, fract(u * 14.0));
      vec3 awnCol = mix(vec3(0.5, 0.08, 0.08), vec3(0.78, 0.72, 0.62), stripe) * (0.3 + 0.7 * lamp + 0.15);
      awnCol = mix(awnCol, vec3(0.65, 0.7, 0.85), step(0.355, Yw));
      c3 = mix(c3, awnCol, awn);
      // the floors above: windows warm or dark, snow on their sills, some flicker, now and then one changes
      float fy = Yw - 0.45;
      float fl = floor(fy / 0.27);
      float vy = fy - fl * 0.27;
      float wc = floor(u / 0.26);
      float wu = u - wc * 0.26;
      float inWall = step(0.0, fy) * step(Yw + 0.07, H - 0.06) * step(wc, 3.0) * step(0.06, u) * step(u, Bw - 0.06);
      float win = smoothstep(0.07, 0.07 + pw, wu) * smoothstep(0.19, 0.19 - pw, wu) * smoothstep(0.05, 0.05 + pw, vy) * smoothstep(0.2, 0.2 - pw, vy) * inWall;
      vec2 wid = vec2(b * 7.0 + wc, fl + side * 13.0);
      float on = step(hash(wid), 0.55);
      float swap = step(hash(wid + 5.0), 0.12);
      on = mix(on, step(0.5, hash(wid + floor(t / 19.0 + hash(wid + 9.0)))), swap);
      float flick = mix(1.0, 0.8 + 0.2 * noise(vec2(t * 3.0, wid.x)), step(0.8, hash(wid + 2.0)));
      vec3 lamp3 = mix(warm, vec3(1.0, 0.85, 0.6), hash(wid + 4.0)) * (0.4 + 0.22 * smoothstep(0.2, 0.05, vy)) * flick;
      vec3 dark = vec3(0.05, 0.07, 0.15) + vec3(0.1, 0.1, 0.18) * smoothstep(0.05, 0.2, vy);
      float bars = max(smoothstep(pw, 0.0, abs(wu - 0.13)), smoothstep(pw, 0.0, abs(vy - 0.13)));
      c3 = mix(c3, mix(dark, lamp3, on) * (1.0 - 0.6 * bars), win);
      // painted shutters beside the windows of some houses
      float shut = step(0.5, hash(vec2(b, side + 29.0)));
      float sh2 = (smoothstep(0.035, 0.035 + pw, wu) * smoothstep(0.068, 0.068 - pw, wu) + smoothstep(0.192, 0.192 + pw, wu) * smoothstep(0.225, 0.225 - pw, wu))
                * smoothstep(0.05, 0.05 + pw, vy) * smoothstep(0.2, 0.2 - pw, vy) * inWall * shut;
      vec3 shutCol = (hash(vec2(b, side + 31.0)) < 0.5 ? vec3(0.12, 0.28, 0.2) : vec3(0.15, 0.22, 0.38)) * (0.45 + 0.8 * lamp);
      shutCol *= 0.85 + 0.15 * step(0.5, fract(vy * 40.0));
      c3 = mix(c3, shutCol, sh2);
      float sill = smoothstep(0.065, 0.065 + pw, wu) * smoothstep(0.195, 0.195 - pw, wu) * step(0.03, vy) * step(vy, 0.05) * inWall;
      c3 = mix(c3, vec3(0.65, 0.7, 0.86) + warm * lamp * 0.2, sill);
      col = c3;
      alpha = 0.93;
      depth = zw;
    }
  } else {
    // the square at the street's end: far houses, a steeple
    float Xe = s.x * zEnd;
    float Ye = s.y * zEnd + h;
    float bi = floor(Xe / 0.55);
    float He = 0.9 + 0.35 * hash(vec2(bi, 21.0));
    He = max(He, 2.1 - abs(Xe - 0.9) * 6.0);
    if (Ye < He && s.y > -h / zEnd) {
      vec2 wg = vec2(Xe * 6.0, Ye * 5.0);
      float wl = step(0.6, hash(floor(wg) + 8.0)) * step(0.25, abs(fract(wg.x) - 0.5)) * step(0.2, abs(fract(wg.y) - 0.5)) * step(0.15, Ye) * step(Ye, He - 0.15);
      col = mix(vec3(0.1, 0.09, 0.14), warm * 0.8, wl);
      alpha = 0.9;
      depth = zEnd;
    }
  }
  // dusk haze down the street
  float fog = 1.0 - exp(-depth * 0.12);
  col = mix(col, haze, fog * 0.8);

  // the square's great tree, far away: tiers, coloured lights, a star
  float Zt = 10.0;
  vec2 tw = vec2(s.x * Zt, s.y * Zt + h);
  if (abs(tw.x) < 0.6 && tw.y > 0.0 && tw.y < 1.6 && Zt < zg + 0.01) {
    float yy = (tw.y - 0.08) / 1.25;
    float tier = fract(yy * 4.0);
    float half_ = 0.4 * (1.0 - yy) * (0.6 + 0.4 * (1.0 - tier));
    float tree = step(0.0, yy) * step(yy, 1.0) * smoothstep(0.01, 0.0, abs(tw.x) - half_);
    float trunk = step(tw.y, 0.08) * step(abs(tw.x), 0.04);
    vec3 tc = mix(vec3(0.03, 0.1, 0.07), haze, 0.45);
    col = mix(col, tc, max(tree, trunk));
    alpha = max(alpha, max(tree, trunk) * 0.92);
    vec2 lg = tw * 16.0;
    vec2 lid = floor(lg);
    float lh = hash(lid + 31.0);
    float bulb = step(0.6, lh) * smoothstep(0.35, 0.05, length(fract(lg) - 0.5)) * tree;
    vec3 bc = lh < 0.7 ? warm : lh < 0.8 ? vec3(1.0, 0.3, 0.25) : lh < 0.9 ? vec3(0.4, 0.9, 0.5) : vec3(0.5, 0.65, 1.0);
    col += bc * bulb * (0.5 + 0.5 * sin(t * (1.0 + lh * 2.0) + lh * 30.0)) * 0.8;
    vec2 st = tw - vec2(0.0, 1.38);
    float ang = atan(st.y, st.x);
    float star = smoothstep(0.08, 0.06, length(st) / (0.6 + 0.4 * cos(ang * 5.0 - 1.5708)));
    col = mix(col, vec3(1.0, 0.88, 0.5), star);
    col += vec3(1.0, 0.8, 0.45) * exp(-length(st) * 6.0) * (0.35 + 0.1 * sin(t * 1.3));
    alpha = max(alpha, star);
  }
  vec4 o = vec4(col * alpha, alpha);

  // calm in the middle, where Portalab's words are
  float mid = smoothstep(0.95, 0.25, length(c / vec2(max(hw, 0.3) * 0.9, 0.42)));
  o.rgb *= (1.0 - 0.28 * mid) * (1.0 - 0.3 * smoothstep(-0.25, -0.5, c.y));
  // the lanterns along the pavements: iron posts, a glowing head, a halo in the falling snow
  float Xp = side * (W - 0.15);
  for (int k = 0; k < 8; k++) {
    float zl = lampOff + float(k) * Ls;
    if (zl > 0.35) {
      float ys = s.y * zl + h;
      float xs = s.x * zl - Xp;
      float thick = 0.012;
      float occl = step(zl, zw + 0.01) * step(zl, zg + 0.01);
      float post = smoothstep(thick + zl * px, thick, abs(xs)) * step(0.0, ys) * step(ys, 0.6) * occl;
      vec2 hd = vec2(xs, ys - 0.64);
      float head = smoothstep(zl * px * 1.5, 0.0, max(abs(hd.x) - 0.03, abs(hd.y) - 0.045)) * occl;
      float frameL = smoothstep(zl * px * 1.5 + 0.006, 0.006, min(abs(abs(hd.x) - 0.03), abs(abs(hd.y) - 0.045)));
      float roof = smoothstep(zl * px * 1.5, 0.0, max(abs(hd.x) - (0.045 - (hd.y - 0.045) * 0.8), abs(hd.y - 0.06) - 0.015)) * occl;
      float f2 = 1.0 - exp(-zl * 0.12);
      o = over(o, mix(vec3(0.03, 0.03, 0.05), haze, f2 * 0.7), max(post, roof));
      vec3 glass = mix(vec3(0.95, 0.74, 0.45), haze, f2 * 0.5) * (0.9 + 0.1 * noise(vec2(t * 4.0, zl)));
      o = over(o, mix(glass, vec3(0.04), frameL * 0.8), head);
      float halo = exp(-length(hd) * 9.0) * (0.35 - 0.2 * f2);
      o = over(o, warm, halo * occl);
    }
  }

  // strings of lights across the street, sagging between the houses, twinkling in a slow chase
  for (int i = 0; i < 5; i++) {
    float zk = i == 0 ? 1.25 : i == 1 ? 2.3 : i == 2 ? 3.6 : i == 3 ? 5.3 : 7.6;
    float Xk = s.x * zk;
    if (abs(Xk) < W && zk < zg + 0.01) {
      float Ha = 0.92 + 0.05 * float(i - 2) * float(i - 2) * 0.1;
      float Yk = Ha - 0.16 * (1.0 - (Xk / W) * (Xk / W));
      float yline = vp.y + (Yk - h) / zk;
      float dy = c.y - yline;
      float f3 = 1.0 - exp(-zk * 0.12);
      o = over(o, vec3(0.04, 0.04, 0.06), smoothstep(px * 1.3, 0.0, abs(dy)) * 0.7);
      float spacing = 0.11;
      float bi = floor(Xk / spacing + 0.5);
      vec2 bp = vec2((Xk - bi * spacing) / zk, dy + 0.012 / zk);
      float rad = 0.009 / zk;
      float d = length(bp / vec2(1.0, 1.3));
      float m = mod(bi + float(i) * 2.0, 4.0);
      vec3 bc = m < 1.0 ? vec3(1.0, 0.78, 0.42) : m < 2.0 ? vec3(1.0, 0.3, 0.25) : m < 3.0 ? vec3(0.45, 0.95, 0.55) : vec3(1.0, 0.85, 0.6);
      float chase = 0.6 + 0.4 * sin(t * 1.2 - bi * 0.9 + float(i));
      bc = mix(bc, haze, f3 * 0.4);
      o = over(o, bc, (smoothstep(rad, rad * 0.5, d) + exp(-d / rad * 0.7) * 0.35) * chase);
    }
  }

  // snow falling, far and fine to near and soft
  o = snowfall(o, c, 50.0, 1.7, 0.1, t, 3.0, 0.4);
  o = snowfall(o, c, 26.0, 1.15, 0.11, t, 7.0, 0.5);
  o = snowfall(o, c, 12.0, 0.65, 0.09, t, 13.0, 0.35);
  gl_FragColor = o;
}
