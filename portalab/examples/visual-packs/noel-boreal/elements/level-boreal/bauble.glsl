  // Northern Christmas bauble — the shape (p, d < 0 inside, ax, t; into o): your level written on a glass
  // Christmas bauble of midnight blue, the aurora mirrored in it, two fine gold garlands above and below the
  // number (its middle kept dark and calm to read), a gold cap on top, frost glitter, a glint now and then.
  float inside = smoothstep(0.03, -0.03, d);
  vec2 q = p / vec2(max(ax, 1.0), 1.0);
  float r2 = clamp(dot(q, q), 0.0, 1.0);
  float nz = sqrt(1.0 - r2);
  float fresnel = pow(1.0 - nz, 2.0);
  // the glass: deep night blue, brighter and greener toward its rim
  vec3 glass = mix(vec3(0.08, 0.17, 0.38), vec3(0.16, 0.5, 0.58), fresnel);
  // the aurora mirrored in it, bending with the sphere
  float wave = q.y * 1.4 + 0.25 * sin(q.x * 3.0 + t * 0.5) - 0.35;
  float aur = exp(-abs(wave) * 7.0) * (0.5 + 0.5 * noise(vec2(q.x * 9.0 + t * 0.3, 1.0)));
  glass += vec3(0.25, 0.95, 0.6) * aur * 0.6 * (0.5 + 0.5 * fresnel);
  // keep the middle calm where the number is
  glass *= mix(0.85, 1.0, smoothstep(0.15, 0.6, abs(q.y)));
  // two gold garlands, festooned, with tiny beads
  for (int k = 0; k < 2; k++) {
    float side = k == 0 ? 1.0 : -1.0;
    float yy = side * (0.62 - 0.08 * cos(q.x * 6.0));
    float line = exp(-abs(q.y - yy) * 40.0);
    float bead = smoothstep(0.12, 0.06, length(vec2(fract(q.x * 4.0 + 0.5) - 0.5, (q.y - yy) * 4.0)));
    glass = mix(glass, vec3(1.0, 0.84, 0.42) * 1.3, clamp(line + bead, 0.0, 1.0) * (0.4 + 0.6 * nz));
  }
  // the light on it: a soft window of light top left, a pin highlight, a glint sweeping across now and then
  glass += vec3(0.9, 0.95, 1.0) * smoothstep(0.32, 0.0, length((q - vec2(-0.35, 0.42)) / vec2(1.0, 0.7))) * 0.45;
  glass += vec3(1.0) * smoothstep(0.08, 0.0, length(q - vec2(-0.42, 0.5))) * 0.8;
  float sweep = mod(t * 0.35, 3.0) * 1.8 - 2.2;
  glass += vec3(1.0, 0.95, 0.85) * exp(-abs(q.x + q.y * 0.6 - sweep) * 12.0) * 0.22 * inside;
  // frost glitter
  vec2 g = q * 16.0;
  float glit = step(0.9, hash(floor(g))) * smoothstep(0.25, 0.0, length(fract(g) - 0.5)) * (0.5 + 0.5 * sin(t * 3.0 + hash(floor(g)) * 30.0));
  glass += vec3(0.85, 0.95, 1.0) * glit * 0.5 * smoothstep(0.2, 0.5, abs(q.y));
  o = over(o, glass, inside);
  // its gold rim
  float rim = smoothstep(0.045, 0.0, abs(d + 0.01));
  vec3 rimCol = mix(vec3(0.55, 0.36, 0.1), vec3(1.0, 0.85, 0.45), smoothstep(-0.6, 0.8, p.y - p.x * 0.3));
  o = over(o, rimCol, rim * 0.9);
  // the cap and its little ring on top
  vec2 cq = p - vec2(0.0, 1.02);
  vec2 cb = abs(cq) - vec2(0.2, 0.07);
  float capMask = smoothstep(0.015, 0.0, max(cb.x, cb.y));
  vec3 capCol = mix(vec3(0.6, 0.4, 0.12), vec3(1.0, 0.86, 0.5), smoothstep(-0.2, 0.2, cq.x * -1.0 + cq.y));
  capCol *= 0.85 + 0.15 * step(0.5, fract(cq.x * 18.0));
  o = over(o, capCol, capMask);
  float loopRing = smoothstep(0.025, 0.0, abs(length(cq - vec2(0.0, 0.13)) - 0.06));
  o = over(o, vec3(0.95, 0.78, 0.38), loopRing);
