  // Northern Christmas level-up — over the whole stage (gl_FragCoord, u_res, u_age = seconds since it started;
  // hash(), noise(), fbm(), over(); writes into o). A seven-second timeline: the polar night falls, aurora
  // curtains come down rippling, at 2.2 s the aurora bursts open from the middle in
  // rays of green and violet with a ring of gold, gold stars fly out and turn, then a gold snow drifts down
  // while the light breathes behind your new level, and everything fades.
  vec2 c = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  float aspect = u_res.x / u_res.y;
  float tl = mod(u_age, 7.0);
  float fade = smoothstep(0.0, 0.5, tl) * smoothstep(6.8, 5.6, tl);
  float burst = smoothstep(2.1, 2.3, tl);
  float since = max(tl - 2.2, 0.0);
  // the polar night
  vec3 night = mix(vec3(0.01, 0.025, 0.07), vec3(0.02, 0.06, 0.13), smoothstep(-0.5, 0.5, c.y));
  o = over(o, night, 0.84 * fade);
  vec2 sg = c * 48.0;
  float sh = hash(floor(sg));
  o = over(o, vec3(0.9, 0.95, 1.0), step(0.985, sh) * smoothstep(0.32, 0.0, length(fract(sg) - 0.5)) * (0.5 + 0.5 * sin(tl * 3.0 + sh * 40.0)) * fade);
  // the curtains coming down, rippling
  float down = smoothstep(0.2, 2.2, tl);
  for (int k = 0; k < 2; k++) {
    float fk = float(k);
    float x = c.x * (1.2 + fk * 0.35) + fk * 1.9;
    float wave = 0.16 * sin(x * 2.1 + tl * (0.7 + fk * 0.25)) + 0.1 * (noise(vec2(x * 1.6, tl * 0.3 + fk * 4.0)) - 0.5);
    float edge = 0.3 - fk * 0.1 + wave - (1.0 - down) * 0.9;
    float above = c.y - edge;
    float rays = 0.45 + 0.55 * noise(vec2(x * 11.0, tl * 0.5 + fk * 3.0));
    float curtain = smoothstep(-0.015, 0.025, above) * exp(-max(above, 0.0) * (3.2 + fk)) * rays;
    vec3 tint = mix(vec3(0.2, 1.0, 0.58), mix(vec3(0.5, 0.35, 1.0), vec3(0.95, 0.4, 0.7), fk), smoothstep(0.02, 0.32, above));
    o = over(o, tint, curtain * (0.5 - fk * 0.14) * fade * (1.0 - 0.45 * burst));
  }
  // the burst: rays of aurora opening from the middle, a gold shock ring
  float rad = length(c);
  vec2 rdir = c / max(rad, 0.0001);
  float front = since * 0.75;
  float rayN = noise(rdir * 3.5 + vec2(since * 0.4, 0.0)) * 0.6 + noise(rdir * 9.0 - vec2(0.0, since * 0.6)) * 0.4;
  float rayMask = smoothstep(0.35, 0.85, rayN) * smoothstep(front + 0.02, front - 0.25, rad) * smoothstep(0.08, 0.2, rad);
  vec3 rayCol = mix(vec3(0.3, 1.0, 0.65), vec3(0.65, 0.45, 1.0), smoothstep(0.15, 0.7, rad));
  float breathe = 0.85 + 0.15 * sin(tl * 2.4);
  o = over(o, rayCol, rayMask * burst * exp(-since * 0.35) * 0.75 * breathe * fade);
  float shock = exp(-abs(rad - since * 1.1) * 40.0) * exp(-since * 1.8);
  o = over(o, vec3(1.0, 0.85, 0.45), shock * burst * fade);
  o = over(o, vec3(1.0, 0.92, 0.7), exp(-rad * 7.0) * burst * (0.25 + 0.5 * exp(-since * 3.0)) * fade);
  o = over(o, vec3(1.0), exp(-abs(tl - 2.2) * 12.0) * 0.3 * fade);
  // a halo of warm light breathing behind the card
  o = over(o, vec3(1.0, 0.8, 0.45), smoothstep(0.42, 0.1, rad) * 0.12 * burst * breathe * fade);
  // gold stars flying out and turning, slowing as they go
  for (int i = 0; i < 22; i++) {
    float fi = float(i);
    float dirA = hash(vec2(fi, 2.0)) * 6.2832;
    float speed = 0.35 + 0.45 * hash(vec2(fi, 3.0));
    float travel = speed * (1.0 - exp(-since * 1.6));
    vec2 at = vec2(cos(dirA), sin(dirA)) * travel - vec2(0.0, 0.03 * since * since);
    vec2 sq = c - at;
    float spin = since * (1.5 + 2.0 * hash(vec2(fi, 4.0)));
    float sa = atan(sq.x, sq.y) + spin;
    float size = 0.012 + 0.014 * hash(vec2(fi, 5.0));
    float reach = mix(size * 0.42, size, pow(0.5 + 0.5 * cos(sa * 5.0), 3.0));
    float starM = smoothstep(reach, reach * 0.65, length(sq));
    float life = burst * smoothstep(4.6, 2.0, since);
    o = over(o, vec3(1.0, 0.86, 0.42), exp(-length(sq) * 70.0) * 0.5 * life * fade);
    o = over(o, vec3(1.0, 0.92, 0.62), starM * life * fade);
  }
  // gold snow drifting down afterwards
  for (int j = 0; j < 30; j++) {
    float fj = float(j);
    float fall = fract(hash(vec2(fj, 11.0)) + since * (0.05 + 0.05 * hash(vec2(fj, 12.0))));
    vec2 pos = vec2((hash(vec2(fj, 13.0)) - 0.5) * aspect + 0.02 * sin(tl * 1.5 + fj), 0.55 - fall * 1.1);
    vec2 gq = abs(c - pos);
    float glint = 0.5 + 0.5 * sin(tl * 6.0 + fj * 2.3);
    float spark = exp(-length(gq) * 260.0) + (exp(-gq.x * 500.0) * exp(-gq.y * 70.0) + exp(-gq.y * 500.0) * exp(-gq.x * 70.0)) * 0.35;
    o = over(o, mix(vec3(1.0, 0.85, 0.5), vec3(0.9, 0.97, 1.0), step(0.6, hash(vec2(fj, 14.0)))), spark * glint * burst * smoothstep(0.0, 0.6, since) * fade);
  }
  // its edges fade out: an ellipse inside its box, fading to nothing well before its sides (never a rectangle)
  vec2 edgeuv = gl_FragCoord.xy / u_res * 2.0 - 1.0;
  o *= smoothstep(1.0, 0.62, length(edgeuv));
