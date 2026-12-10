uniform sampler2D uHomeTex;
uniform sampler2D uRandTex;
uniform sampler2D uVelGrid;

uniform vec2 uCursorPrev;
uniform vec2 uCursorCurr;
uniform vec2 uCursorVel;
uniform float uCursorSpeed;
uniform float uDt;
uniform float uTime;
uniform float uAspect;

uniform float uR;
uniform float uDrag;
uniform float uSwirl;
uniform float uPush;
uniform float uTurb;
uniform float uZKick;
uniform float uCohesion;

uniform float uKSilk;
uniform float uDampSilk;
uniform float uKHair;
uniform float uDampHair;
uniform float uKBead;
uniform float uDampBead;
uniform float uKDust;
uniform float uDampDust;
uniform float uDustReturnCurl;
uniform float uMaxDisp;
uniform float uMaxDispZ;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);

  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));

  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec2 curlNoise(vec2 p) {
  const float e = 0.05;
  float n1 = valueNoise(p + vec2(0.0, e));
  float n2 = valueNoise(p - vec2(0.0, e));
  float n3 = valueNoise(p + vec2(e, 0.0));
  float n4 = valueNoise(p - vec2(e, 0.0));
  float dndy = (n1 - n2) / (2.0 * e);
  float dndx = (n3 - n4) / (2.0 * e);
  return vec2(dndy, -dndx);
}

void main() {
  vec2 uv = gl_FragCoord.xy / resolution.xy;

  vec4 home = texture2D(uHomeTex, uv);
  vec4 rands = texture2D(uRandTex, uv);
  vec3 disp = texture2D(textureDisp, uv).xyz;
  vec3 vel = texture2D(textureVel, uv).xyz;

  vec2 posXY = home.xy + disp.xy;
  float fiberType = home.w;
  float rand1 = rands.x;
  float rand2 = rands.y;

  // Capsule distance from cursor segment [uCursorPrev, uCursorCurr]
  vec2 seg = uCursorCurr - uCursorPrev;
  float segLenSq = dot(seg, seg);
  float t = segLenSq > 1e-10 ? clamp(dot(posXY - uCursorPrev, seg) / segLenSq, 0.0, 1.0) : 0.0;
  vec2 nearest = uCursorPrev + seg * t;
  vec2 d = posXY - nearest;
  float dist = length(d);

  float invR = 1.0 / max(uR, 1e-4);
  float w = exp(-pow(dist * invR, 2.0));
  float speedFactor = mix(0.15, 1.0, smoothstep(0.02, 1.2, uCursorSpeed));
  float influence = w * speedFactor;

  vec3 accel = vec3(0.0);

  if (influence > 1e-5) {
    vec2 dirD = dist > 1e-5 ? d / dist : vec2(0.0);
    vec2 perp = vec2(-dirD.y, dirD.x);
    float crossVal = uCursorVel.x * d.y - uCursorVel.y * d.x;
    float crossSign = crossVal >= 0.0 ? 1.0 : -1.0;
    float core = 1.0 / (0.3 + dist * invR);

    // 1. DRAG (fluid advection)
    accel.xy += uDrag * (uCursorVel - vel.xy) * influence;

    // 2. SWIRL (wake vortex)
    accel.xy += uSwirl * perp * crossSign * core * influence;

    // 3. PUSH (open vortex eye)
    accel.xy += uPush * dirD * influence;

    // 4. TURBULENCE (coherent curl noise + tiny per-fiber jitter)
    vec2 curl = curlNoise(home.xy * 6.0 + uTime * 0.3);
    vec2 jitter = vec2(rand1 - 0.5, rand2 - 0.5) * 0.3;
    accel.xy += (uTurb * curl + jitter) * influence;

    // 5. Z KICK
    accel.z += uZKick * (rand2 - 0.5 + 0.5 * uCursorSpeed) * influence;
  }

  // 6. Per-type spring to home (always active)
  float k = uKSilk;
  float damp = uDampSilk;
  float springVar = 0.8 + 0.4 * rand1;
  bool isDust = fiberType > 3.5;
  if (isDust) {
    k = uKDust;
    damp = uDampDust;
    springVar = 0.7 + 0.6 * rand1;
  } else if (fiberType > 2.5) {
    k = uKBead;
    damp = uDampBead;
  } else if (fiberType > 1.5) {
    k = uKHair;
    damp = uDampHair;
  }

  accel += -k * springVar * disp;

  if (isDust) {
    float dispLen = length(disp);
    if (dispLen > 0.01) {
      accel.xy += uDustReturnCurl * curlNoise(home.xy * 5.0 + uTime * 0.2) * clamp(dispLen / 0.1, 0.0, 1.0);
    }
  }

  vel += accel * uDt;

  // 7. Velocity cohesion grid smoothing (skip for dust)
  if (uCohesion > 0.0 && fiberType < 3.5) {
    vec2 gridUv = vec2(posXY.x + 0.5, posXY.y * uAspect + 0.5);
    vec4 grid = texture2D(uVelGrid, gridUv);
    if (grid.z > 0.01) {
      vec2 avgVel = grid.xy / max(grid.z, 0.001);
      vel.xy += uCohesion * (avgVel - vel.xy) * min(uDt * 12.0, 1.0);
    }
  }

  // 8. Damping
  vel *= exp(-damp * uDt);

  // Reduce outward velocity component when at MAX_DISP / MAX_DISP_Z
  float dispXY = length(disp.xy);
  if (dispXY >= uMaxDisp * 0.999 && dispXY > 1e-6) {
    vec2 outDir = disp.xy / dispXY;
    float vOut = dot(vel.xy, outDir);
    if (vOut > 0.0) {
      vel.xy -= vOut * outDir;
    }
  }
  if ((disp.z >= uMaxDispZ * 0.999 && vel.z > 0.0) || (disp.z <= -uMaxDispZ * 0.999 && vel.z < 0.0)) {
    vel.z = 0.0;
  }

  // Snap to rest when |disp| < 1e-4 and |vel| < 1e-3
  if (influence <= 1e-5 && dot(disp, disp) < 1e-8 && dot(vel, vel) < 1e-6) {
    vel = vec3(0.0);
  }

  gl_FragColor = vec4(vel, 0.0);
}
