  // Northern Christmas celebration — over its stage, centred on the reward (gl_FragCoord, u_res, u_age, 3 s):
  // a flash of warm light, then a burst of snowflakes and gold sparks flying out of the reward, the sparks
  // twinkling as they arc down, the flakes turning as they drift, a thin ring of aurora green spreading.
  vec2 c = (gl_FragCoord.xy - 0.5 * u_res) / u_res.y;
  float age = u_age;
  float fade = smoothstep(3.0, 2.2, age) * smoothstep(0.0, 0.1, age);
  float rad = length(c);
  // the flash and the ring
  o = over(o, vec3(1.0, 0.9, 0.65), exp(-rad * 9.0) * exp(-age * 3.5) * 0.8 * fade);
  float ring = exp(-abs(rad - age * 0.45) * 55.0) * exp(-age * 1.6);
  o = over(o, vec3(0.35, 1.0, 0.7), ring * 0.55 * fade);
  // gold sparks: thrown out, pulled down, a short tail, twinkling
  for (int k = 0; k < 36; k++) {
    float fk = float(k);
    float dirA = hash(vec2(fk, 1.0)) * 6.2832;
    float speed = 0.25 + 0.4 * hash(vec2(fk, 2.0));
    float go = 1.0 - exp(-age * 2.4);
    vec2 at = vec2(cos(dirA), sin(dirA) * 0.8 + 0.35) * speed * go - vec2(0.0, 0.12 * age * age);
    vec2 vel = vec2(cos(dirA), sin(dirA) * 0.8 + 0.35) * speed * 2.4 * exp(-age * 2.4) - vec2(0.0, 0.24 * age);
    vec2 q = c - at;
    vec2 back = normalize(vel + vec2(0.0001));
    float along = dot(q, -back);
    float tail = exp(-abs(q.x * back.y - q.y * back.x) * 400.0) * smoothstep(0.06, 0.0, along) * step(0.0, along);
    float tw = 0.55 + 0.45 * sin(age * 18.0 + fk * 2.1);
    float life = smoothstep(2.8, 1.2, age + hash(vec2(fk, 3.0)) * 0.6);
    o = over(o, vec3(1.0, 0.8, 0.35), tail * 0.6 * life * fade);
    o = over(o, vec3(1.0, 0.93, 0.7), (exp(-length(q) * 280.0) + exp(-length(q) * 60.0) * 0.25) * tw * life * fade);
  }
  // snowflakes: six arms, turning as they drift out and down
  for (int k = 0; k < 14; k++) {
    float fk = float(k);
    float dirA = hash(vec2(fk, 7.0)) * 6.2832;
    float speed = 0.18 + 0.25 * hash(vec2(fk, 8.0));
    vec2 at = vec2(cos(dirA), sin(dirA) * 0.7 + 0.2) * speed * (1.0 - exp(-age * 2.0)) - vec2(0.0, 0.05 * age) + vec2(0.015 * sin(age * 3.0 + fk), 0.0);
    vec2 q = c - at;
    float size = 0.018 + 0.016 * hash(vec2(fk, 9.0));
    float fa = atan(q.y, q.x) + age * (1.0 + hash(vec2(fk, 10.0)));
    float fr = length(q) / size;
    float arm = abs(fract(fa / 1.0472) - 0.5) * 1.0472 * fr;
    float flake = smoothstep(0.09, 0.03, arm) * step(fr, 1.0);
    float twig = smoothstep(0.08, 0.02, abs(fr - 0.6)) * smoothstep(0.28, 0.12, arm);
    float hub = smoothstep(0.22, 0.12, fr);
    float life = smoothstep(3.0, 1.8, age);
    o = over(o, vec3(0.88, 0.95, 1.0), clamp(flake + twig + hub, 0.0, 1.0) * 0.9 * life * fade);
  }
  // its edges fade out: an ellipse inside its box, fading to nothing well before its sides (never a rectangle)
  vec2 edgeuv = gl_FragCoord.xy / u_res * 2.0 - 1.0;
  o *= smoothstep(1.0, 0.62, length(edgeuv));
