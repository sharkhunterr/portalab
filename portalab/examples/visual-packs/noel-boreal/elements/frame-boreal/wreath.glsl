  // Northern Christmas frame — the shape's frame: p (in half heights), d (distance to its edge, < 0 inside),
  // ax (its width over its height), t (time); writes its colour into o. A bevelled gold ring round the avatar,
  // lit from the top left, rimed with frost and capped with snow on top, a velvet bow below, a string of
  // little lights round it twinkling one after the other, a glint running along the gold.
  float ang = atan(p.y, p.x);
  vec2 dir = p / max(length(p), 0.0001);
  // the gold ring: a bevel across its band, a soft light from the top left, a sharp glint going round
  float across = clamp((d - 0.085) / 0.065, -1.0, 1.0);
  float ring = smoothstep(0.012, 0.0, abs(d - 0.085) - 0.065);
  vec3 nrm = normalize(vec3(dir * across * 0.9, sqrt(max(1.0 - across * across * 0.81, 0.0))));
  vec3 lightDir = normalize(vec3(-0.5, 0.7, 0.6));
  float diff = max(dot(nrm, lightDir), 0.0);
  float spec = pow(max(dot(reflect(-lightDir, nrm), vec3(0.0, 0.0, 1.0)), 0.0), 18.0);
  float brushed = 0.92 + 0.08 * noise(vec2(ang * 40.0, d * 30.0));
  vec3 gold = mix(vec3(0.42, 0.26, 0.06), vec3(0.95, 0.76, 0.32), diff) * brushed;
  gold += vec3(1.0, 0.93, 0.7) * spec * 0.8;
  float sweep = mod(t * 0.9, 6.2832) - 3.1416;
  float run = abs(mod(ang - sweep + 3.1416, 6.2832) - 3.1416);
  gold += vec3(1.0, 0.95, 0.8) * exp(-run * 9.0) * smoothstep(1.0, 0.2, abs(across)) * 0.7;
  // a thin engraved groove in the middle of the band
  gold *= 1.0 - 0.35 * exp(-abs(across) * 22.0);
  o = over(o, gold, ring);
  // frost: rime crystals creeping over the gold, thicker toward the top
  float rimeZone = smoothstep(-0.2, 0.9, dir.y);
  float rime = smoothstep(0.66, 0.84, noise(p * 22.0) * 0.6 + noise(p * 55.0) * 0.4 + rimeZone * 0.2) * (0.35 + 0.65 * rimeZone);
  o = over(o, vec3(0.86, 0.94, 1.0), rime * ring * 0.75);
  // the snow lying on top of the ring, in soft lumps
  float cap = smoothstep(0.15, 0.75, dir.y);
  float lumps = 0.03 + 0.045 * noise(vec2(ang * 9.0, 2.0));
  float snow = smoothstep(0.012, 0.0, d - 0.13 - lumps * cap) * step(0.06, d) * cap;
  vec3 snowCol = mix(vec3(0.62, 0.72, 0.88), vec3(0.97, 0.98, 1.0), smoothstep(0.08, 0.2, d) * (0.6 + 0.4 * dir.y) + 0.2);
  o = over(o, snowCol, snow);
  // the string of lights round the ring, each lighting in turn
  float count = 14.0;
  float a = (ang / 6.2832 + 0.5) * count;
  float idx = floor(a);
  float arc = (fract(a) - 0.5) * 6.2832 / count * (1.0 + d);
  float bulbD = length(vec2(arc, d - 0.19));
  float chase = 0.25 + 0.75 * pow(0.5 + 0.5 * sin(t * 2.2 - idx * 0.9), 3.0);
  vec3 bulbCol = mod(idx, 3.0) < 1.0 ? vec3(1.0, 0.82, 0.42) : mod(idx, 3.0) < 2.0 ? vec3(1.0, 0.96, 0.88) : vec3(0.55, 0.95, 0.75);
  float notBow = smoothstep(0.25, 0.45, abs(ang + 1.5708));
  o = over(o, bulbCol, exp(-bulbD * 16.0) * 0.7 * chase * notBow * step(0.0, d));
  o = over(o, mix(bulbCol, vec3(1.0), 0.5 * chase), smoothstep(0.042, 0.026, bulbD) * (0.55 + 0.45 * chase) * notBow);
  // the velvet bow at the bottom: two loops, two tails and a knot, deep red with a sheen
  vec2 b = p - vec2(0.0, -1.1);
  vec2 bl = vec2(abs(b.x), b.y);
  float loop = length((bl - vec2(0.17, 0.02)) / vec2(0.17, 0.1));
  float tail = step(abs(bl.x - 0.08 - 0.25 * -bl.y), 0.04) * step(-0.24, bl.y) * step(bl.y, 0.0);
  float knot = length(b / vec2(0.06, 0.07));
  float bow = max(max(smoothstep(1.0, 0.9, loop), tail), smoothstep(1.0, 0.85, knot));
  vec3 velvet = mix(vec3(0.32, 0.02, 0.05), vec3(0.72, 0.08, 0.12), smoothstep(-0.12, 0.1, b.y) * (1.0 - 0.6 * smoothstep(0.6, 1.0, loop)));
  velvet += vec3(1.0, 0.6, 0.5) * exp(-abs(loop - 0.55) * 10.0) * 0.12 * step(loop, 1.0);
  o = over(o, velvet, bow * step(0.0, d + 0.02));
  // a few snow sparkles drifting just outside the ring
  vec2 g = p * 9.0 + vec2(0.0, t * 0.6);
  float sparkle = step(0.93, hash(floor(g))) * smoothstep(0.2, 0.0, length(fract(g) - 0.5));
  o = over(o, vec3(0.9, 0.96, 1.0), sparkle * smoothstep(0.1, 0.25, d) * smoothstep(0.55, 0.3, d) * (0.5 + 0.5 * sin(t * 4.0 + g.x)));
