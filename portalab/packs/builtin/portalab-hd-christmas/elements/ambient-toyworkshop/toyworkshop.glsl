// Portalab — ambient/toyworkshop: Santa's workshop at night — a plank wall, bunting under the beam, two enamel
// lamps swaying, brass gears turning on the sides, and along the bottom a conveyor belt carrying wrapped presents
// that now and then hop, golden sparkles rising from them (HD)

// a brass gear: teeth, a rim, five holes, a hub — shaded by the lamps above
vec4 gear(vec4 o, vec2 c, vec2 at, float R, float teeth, float turn, float px) {
  vec2 q = c - at;
  float r = length(q);
  if (r > R * 1.2) return o;
  float a = atan(q.y, q.x) - turn;
  float tooth = clamp(cos(a * teeth) * 2.5, -1.0, 1.0) * 0.5 + 0.5;
  float outer = R * (0.9 + 0.1 * tooth);
  float body = smoothstep(outer + px, outer, r);
  float ha = (fract(a * 0.795775 + 0.5) - 0.5) * 1.2566;
  float holes = smoothstep(R * 0.17, R * 0.17 - px, length(vec2(r * cos(ha) - R * 0.55, r * sin(ha))));
  float hub = smoothstep(R * 0.14 + px, R * 0.14, r);
  float rim = smoothstep(px * 2.0, 0.0, abs(r - R * 0.8)) * 0.5 + smoothstep(px * 2.0, 0.0, abs(r - R * 0.3)) * 0.4;
  vec2 nrm = q / max(r, 1e-4);
  float lit = 0.55 + 0.45 * dot(nrm, normalize(vec2(-0.3, 1.0))) * smoothstep(0.0, R, r);
  vec3 brass = vec3(0.62, 0.45, 0.2) * lit * (0.75 + 0.25 * tooth);
  brass = mix(brass, vec3(0.25, 0.17, 0.08), rim);
  brass = mix(brass, vec3(0.2, 0.13, 0.07), hub * 0.6);
  o = over(o, vec3(0.03, 0.02, 0.01), smoothstep(outer + 0.02, outer, r) * 0.35 * (1.0 - body));
  return over(o, brass, body * (1.0 - holes));
}

// a wrapped present standing on the belt (x from its middle, y from its bottom), seen a little from above
vec4 present(vec4 o, vec2 q, float w, float hgt, vec3 paper, vec3 ribbon, float kind, float px, float lampLit) {
  vec2 dep = vec2(0.026, 0.02);
  float hw2 = 0.5 * w;
  float rw = 0.008;
  // front face
  float front = smoothstep(px, 0.0, abs(q.x) - hw2) * smoothstep(px, 0.0, abs(q.y - 0.5 * hgt) - 0.5 * hgt);
  // top face (a parallelogram going back to the right)
  float ty = (q.y - hgt) / dep.y;
  float tx = q.x - ty * dep.x;
  float top = step(0.0, ty) * smoothstep(1.0 + px / dep.y, 1.0, ty) * smoothstep(px, 0.0, abs(tx) - hw2) * (1.0 - front);
  // right side
  float sx = (q.x - hw2) / dep.x;
  float sy = q.y - sx * dep.y;
  float side = step(0.0, sx) * smoothstep(1.0 + px / dep.x, 1.0, sx) * smoothstep(px, 0.0, abs(sy - 0.5 * hgt) - 0.5 * hgt) * (1.0 - front);
  // the paper's pattern
  vec2 pp = vec2(q.x, q.y);
  float pat = 0.0;
  if (kind < 1.0) pat = step(0.5, fract((pp.x + pp.y) * 45.0));
  else if (kind < 2.0) pat = smoothstep(0.32, 0.22, length(fract(pp * 38.0) - 0.5));
  else if (kind < 3.0) pat = step(0.6, fract(pp.x * 30.0)) * 0.6;
  vec3 pap = mix(paper, mix(paper, vec3(1.0, 0.95, 0.85), 0.55), pat * 0.55);
  // ribbons: a cross on the front and on the top
  float rbF = max(smoothstep(rw + px, rw, abs(q.x)), smoothstep(rw + px, rw, abs(q.y - 0.5 * hgt)));
  float rbT = max(smoothstep(rw + px, rw, abs(tx)), smoothstep(0.18, 0.12, abs(ty - 0.5)));
  float rbS = smoothstep(rw + px, rw, abs(sy - 0.5 * hgt));
  float shade = 0.55 + 0.45 * lampLit;
  vec3 fc = mix(pap, ribbon, rbF) * shade;
  vec3 tc = mix(pap, ribbon, rbT) * shade * 1.3;
  vec3 sc = mix(pap, ribbon, rbS) * shade * 0.6;
  o = over(o, sc, side);
  o = over(o, tc, top);
  o = over(o, fc * (0.9 + 0.1 * smoothstep(0.0, hgt, q.y)), front);
  // the bow on top: two loops, a knot, two tails
  vec2 b = q - vec2(dep.x * 0.5, hgt + dep.y * 0.5);
  vec2 l1 = mat2(0.83, -0.56, 0.56, 0.83) * (b - vec2(-0.014, 0.012));
  vec2 l2 = mat2(0.83, 0.56, -0.56, 0.83) * (b - vec2(0.014, 0.012));
  float loop1 = smoothstep(1.0, 0.85, length(l1 / vec2(0.018, 0.011)));
  float loop2 = smoothstep(1.0, 0.85, length(l2 / vec2(0.018, 0.011)));
  float hole = smoothstep(0.55, 0.35, length(l1 / vec2(0.018, 0.011))) + smoothstep(0.55, 0.35, length(l2 / vec2(0.018, 0.011)));
  float knot = smoothstep(0.0075, 0.0055, length(b - vec2(0.0, 0.006)));
  vec3 bow = ribbon * shade * 1.15;
  o = over(o, bow * 0.85, max(loop1, loop2) * (1.0 - 0.5 * clamp(hole, 0.0, 1.0)));
  o = over(o, bow, knot);
  return o;
}

void main() {
  float t = mod(u_time, 1200.0);
  vec2 c = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  float hw = 0.5 * u_res.x / u_res.y;
  float px = 1.2 / u_res.y;
  vec4 o = vec4(0.0);

  // the two lamps, swaying a little: where their light falls
  float lx = 0.58 * hw;
  float swL = 0.04 * sin(t * 0.5);
  float swR = 0.04 * sin(t * 0.43 + 1.3);
  float cord = 0.13;
  vec2 lampL = vec2(-lx, 0.455) + vec2(sin(swL), -cos(swL)) * cord;
  vec2 lampR = vec2(lx, 0.455) + vec2(sin(swR), -cos(swR)) * cord;
  float flick = 0.95 + 0.05 * noise(vec2(t * 3.0, 1.0));
  float poolL = exp(-length((c - lampL - vec2(0.0, -0.06)) * vec2(1.0, 0.7)) * 4.5);
  float poolR = exp(-length((c - lampR - vec2(0.0, -0.06)) * vec2(1.0, 0.7)) * 4.5);
  float light = clamp((poolL + poolR) * flick, 0.0, 1.0);

  // the plank wall: each plank its own tone, its grain, the nails; calm and dark in the middle
  float pwid = 0.085;
  float pid = floor(c.x / pwid);
  float pu = fract(c.x / pwid);
  float tone = 0.8 + 0.3 * hash(vec2(pid, 1.0));
  float grain = noise(vec2(c.x * 70.0 + pid * 3.0, c.y * 4.0 + 7.0 * noise(vec2(c.x * 20.0, c.y * 1.5))));
  vec3 wood = vec3(0.3, 0.17, 0.09) * tone * (0.8 + 0.3 * grain);
  wood *= 1.0 - 0.6 * smoothstep(0.06, 0.0, min(pu, 1.0 - pu));
  vec2 nail = vec2((pu - 0.5) * pwid, mod(c.y + 0.5, 0.3) - 0.15);
  wood = mix(wood, vec3(0.08, 0.06, 0.05), smoothstep(0.004, 0.002, length(nail - vec2(0.0, 0.0))));
  float calm = smoothstep(0.1, 0.75, length(c / vec2(max(hw, 0.3), 0.55)));
  vec3 wall = wood * (0.26 + 1.5 * light) * (0.75 + 0.25 * calm);
  wall = mix(wall, wall * vec3(1.0, 0.85, 0.7), 0.3);
  o = over(o, wall, 0.82);

  // light cones below the lamps, dust turning in them
  for (int i = 0; i < 2; i++) {
    vec2 lp = i == 0 ? lampL : lampR;
    vec2 d = c - lp;
    float cone = smoothstep(0.0, -0.05, d.y) * smoothstep(0.1 + 0.42 * -d.y, 0.0, abs(d.x)) * exp(d.y * 2.2);
    vec2 mg = c * 90.0 + vec2(sin(t * 0.2 + c.y * 4.0) * 2.0, t * 0.6);
    float mote = step(0.97, hash(floor(mg) + float(i) * 7.0)) * smoothstep(0.3, 0.0, length(fract(mg) - 0.5));
    o = over(o, vec3(1.0, 0.8, 0.5), cone * (0.1 + mote * 0.7) * flick);
  }

  // brass gears on the sides, meshed in pairs, turning slowly
  float k = mix(0.7, 1.0, smoothstep(0.3, 0.8, hw));
  float rot = t * 0.25;
  o = gear(o, c, vec2(-hw - 0.02 - 0.03 * (1.0 - k), 0.05), 0.15 * k, 16.0, rot, px);
  float wide = smoothstep(0.32, 0.5, hw);
  if (wide > 0.5) o = gear(o, c, vec2(-hw + 0.11 * k, 0.17 * k + 0.05), 0.08 * k, 9.0, -rot * 16.0 / 9.0 + 0.2, px);
  o = gear(o, c, vec2(hw + 0.03 + 0.03 * (1.0 - k), -0.02), 0.16 * k, 16.0, -rot * 0.9, px);
  if (wide > 0.5) o = gear(o, c, vec2(hw - 0.12 * k, 0.12 * k - 0.02), 0.085 * k, 9.0, rot * 0.9 * 16.0 / 9.0 + 0.1, px);

  // the beam under the roof and the bunting hanging from it
  float beam = smoothstep(0.445, 0.445 + px, c.y);
  vec3 beamCol = vec3(0.16, 0.09, 0.05) * (0.7 + 0.3 * noise(vec2(c.x * 30.0, c.y * 200.0))) * (0.8 + 0.5 * light);
  o = over(o, beamCol, beam);
  o = over(o, vec3(0.0), smoothstep(0.445, 0.43, c.y) * smoothstep(0.41, 0.445, c.y) * 0.35);
  float span = 0.36;
  float sid = floor(c.x / span);
  float su = fract(c.x / span);
  float sag = 0.445 - 0.035 * (1.0 - pow(2.0 * su - 1.0, 2.0));
  o = over(o, vec3(0.75, 0.7, 0.6) * (0.5 + 0.5 * light), smoothstep(px * 1.2, 0.0, abs(c.y - sag)));
  float fid = floor(c.x / 0.036);
  float fu = fract(c.x / 0.036) - 0.5;
  float fy = (sag - c.y) / 0.034;
  float flag = step(0.0, fy) * step(fy, 1.0) * step(abs(fu), 0.42 * (1.0 - fy)) * step(0.04, su) * step(su, 0.96);
  float fm = mod(fid, 3.0);
  vec3 flagCol = fm < 1.0 ? vec3(0.6, 0.08, 0.08) : fm < 2.0 ? vec3(0.08, 0.36, 0.18) : vec3(0.82, 0.74, 0.55);
  flagCol *= (0.45 + 0.6 * light) * (0.85 + 0.15 * sin(t * 1.3 + fid));
  o = over(o, flagCol, flag);

  // the enamel lamps: their cords, shades, glowing bulbs
  for (int i = 0; i < 2; i++) {
    vec2 hook = vec2(i == 0 ? -lx : lx, 0.455);
    float sw = i == 0 ? swL : swR;
    vec2 q = mat2(cos(sw), sin(sw), -sin(sw), cos(sw)) * (c - hook);
    float cordA = smoothstep(px * 1.5, 0.0, abs(q.x)) * step(-cord, q.y) * step(q.y, 0.0);
    o = over(o, vec3(0.05, 0.04, 0.03), cordA);
    float sy = (q.y + cord) / 0.055;
    float shade = step(-1.0, sy) * step(sy, 0.0) * smoothstep(px, 0.0, abs(q.x) - (0.016 + 0.05 * (-sy)));
    float rim = shade * smoothstep(-0.85, -1.0, sy);
    vec3 enamel = (i == 0 ? vec3(0.1, 0.32, 0.2) : vec3(0.5, 0.1, 0.1)) * (0.6 + 0.5 * smoothstep(0.03, -0.03, q.x));
    o = over(o, mix(enamel, vec3(0.85, 0.8, 0.65), rim), shade);
    vec2 bq = q - vec2(0.0, -cord - 0.056);
    float bulb = smoothstep(0.016, 0.012, length(bq * vec2(1.0, 1.4))) * step(bq.y, 0.0);
    o = over(o, vec3(1.0, 0.92, 0.7) * flick, bulb);
    o = over(o, vec3(1.0, 0.75, 0.4), (exp(-length(bq) * 22.0) * 0.6 + exp(-length(bq) * 7.0) * 0.12) * flick);
  }

  // the floor in shadow below
  o = over(o, vec3(0.03, 0.02, 0.015), smoothstep(-0.38, -0.5, c.y) * 0.6);
  // the conveyor: a moving belt, its rollers turning, a riveted rail, legs
  float v = 0.055;
  float belt = -0.36;
  float leg = abs(fract(c.x / 0.5) - 0.5) * 0.5;
  o = over(o, vec3(0.06, 0.05, 0.05), step(c.y, belt - 0.05) * smoothstep(0.014 + px, 0.014, leg));
  float rail = step(belt - 0.06, c.y) * step(c.y, belt - 0.022);
  float rivet = smoothstep(0.004, 0.0025, length(vec2((fract(c.x / 0.05) - 0.5) * 0.05, c.y - belt + 0.041)));
  vec3 railCol = vec3(0.22, 0.24, 0.26) * (0.6 + 0.5 * smoothstep(belt - 0.06, belt - 0.022, c.y)) * (0.6 + 0.6 * light);
  railCol = mix(railCol, vec3(0.5, 0.5, 0.52), rivet);
  o = over(o, railCol, rail);
  float rx = mod(c.x - v * t, 0.06) - 0.03;
  vec2 rq = vec2(rx, c.y - (belt - 0.012));
  float roller = smoothstep(0.011 + px, 0.011, length(rq)) * step(belt - 0.022, c.y) * step(c.y, belt);
  float spoke = smoothstep(0.003, 0.0, abs(sin(atan(rq.y, rq.x) * 2.0 + t * v / 0.011)) * length(rq));
  o = over(o, vec3(0.12, 0.12, 0.13), step(belt - 0.022, c.y) * step(c.y, belt));
  o = over(o, mix(vec3(0.35, 0.35, 0.37), vec3(0.15), spoke), roller);
  float band = step(belt, c.y) * step(c.y, belt + 0.012);
  float tread = 0.8 + 0.2 * step(0.5, fract((c.x - v * t) * 60.0));
  o = over(o, vec3(0.1, 0.09, 0.09) * tread * (0.7 + 0.6 * light), band);

  // the presents riding on it: one per slot, each its size, paper and ribbon; now and then one hops
  float slotW = 0.23;
  float xs = c.x - v * t;
  float base = floor(xs / slotW);
  for (int j = -1; j < 2; j++) {
    float sl = base + float(j);
    float hs = hash(vec2(sl, 3.0));
    if (hs > 0.12) {
      float w = 0.07 + 0.06 * hash(vec2(sl, 4.0));
      float hgt = 0.055 + 0.065 * hash(vec2(sl, 5.0));
      float cx = (sl + 0.5) * slotW + (hash(vec2(sl, 6.0)) - 0.5) * 0.05;
      float hop = mod(t + hash(vec2(sl, 7.0)) * 9.0, 9.0);
      float jump = hop < 0.7 ? sin(hop / 0.7 * 3.1416) * 0.025 : 0.0;
      vec2 q = vec2(xs - cx, c.y - belt - 0.012 - jump);
      float pick = hash(vec2(sl, 8.0));
      vec3 paper = pick < 0.25 ? vec3(0.62, 0.07, 0.08) : pick < 0.45 ? vec3(0.07, 0.36, 0.2) : pick < 0.62 ? vec3(0.1, 0.18, 0.45)
                 : pick < 0.8 ? vec3(0.78, 0.66, 0.42) : vec3(0.45, 0.12, 0.38);
      float rp = hash(vec2(sl, 9.0));
      vec3 ribbon = rp < 0.4 ? vec3(0.95, 0.76, 0.3) : rp < 0.7 ? vec3(0.92, 0.9, 0.85) : vec3(0.75, 0.1, 0.12);
      float kind = floor(hash(vec2(sl, 10.0)) * 4.0);
      // a soft shadow on the belt
      o = over(o, vec3(0.0), smoothstep(0.5 * w + 0.02, 0.5 * w - 0.01, abs(q.x - 0.01)) * smoothstep(0.012, 0.0, abs(c.y - belt - 0.012)) * (0.5 - jump * 10.0));
      o = present(o, q, w, hgt, paper, ribbon, kind, px, light);
    }
  }

  // golden sparkles rising from the presents, little four-point stars blinking
  vec2 sg = c * 22.0 + vec2(0.0, -t * 0.35);
  vec2 sid2 = floor(sg);
  float sh = hash(sid2 + 2.0);
  vec2 sf = fract(sg) - 0.5 - (vec2(hash(sid2 + 4.0), hash(sid2 + 6.0)) - 0.5) * 0.5;
  float blink = pow(max(0.0, sin(t * (0.6 + sh) + sh * 40.0)), 6.0);
  float starS = (exp(-abs(sf.x) * 60.0) * exp(-abs(sf.y) * 9.0) + exp(-abs(sf.y) * 60.0) * exp(-abs(sf.x) * 9.0) + exp(-length(sf) * 18.0)) * step(0.86, sh);
  float rise = smoothstep(0.25, -0.35, c.y) * (0.4 + 0.6 * calm);
  o = over(o, vec3(1.0, 0.86, 0.5), clamp(starS * blink, 0.0, 1.0) * rise);
  vec2 dg = c * 80.0 + vec2(2.0 * sin(c.y * 4.0 + t * 0.2), -t * 1.2);
  float dh = hash(floor(dg) + 9.0);
  float dust = step(0.985, dh) * smoothstep(0.3, 0.0, length(fract(dg) - 0.5)) * (0.5 + 0.5 * sin(t * 2.5 + dh * 50.0));
  o = over(o, vec3(1.0, 0.82, 0.45), dust * 0.5 * smoothstep(0.35, -0.3, c.y) * (0.4 + 0.6 * calm));
  gl_FragColor = o;
}
