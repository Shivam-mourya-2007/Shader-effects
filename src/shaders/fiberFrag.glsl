uniform int uType;
uniform float uBrightness;
uniform float uExposure;
uniform float uGamma;
uniform float uContrast;
uniform float uSparkle;
uniform vec2 uPointerNdc;

uniform float uOpacityFill;
uniform float uOpacitySilk;
uniform float uOpacityHair;
uniform float uOpacityBead;
uniform float uOpacityDust;

varying vec3 vColor;
varying vec2 vFiberDir;
varying vec2 vLocal;
varying float vDispLen;

void main() {
  vec3 c = vColor * uBrightness * uExposure;
  c = pow(max(c, vec3(0.0)), vec3(uGamma));
  c = (c - 0.5) * uContrast + 0.5;
  c = clamp(c, 0.0, 1.0);

  float alpha = 0.0;

  if (uType == 0) {
    // FILL: soft round sprite
    float r = length(vLocal);
    if (r > 1.0) discard;
    alpha = smoothstep(1.0, 0.0, r) * uOpacityFill;
  } else if (uType == 1) {
    // SILK: oriented streak with soft ends + anisotropic sparkle
    float alphaAlong = smoothstep(1.0, 0.35, abs(vLocal.x));
    float alphaAcross = smoothstep(1.0, 0.1, abs(vLocal.y));
    alpha = alphaAlong * alphaAcross * uOpacitySilk;

    vec2 lightDir = normalize(vec2(0.55, 0.75) + uPointerNdc * 0.35);
    float ndotl = abs(dot(normalize(vFiberDir), lightDir));
    float sparkle = 1.0 + uSparkle * pow(1.0 - ndotl, 16.0);
    c = clamp(c * sparkle, 0.0, 1.0);
  } else if (uType == 2) {
    // HAIR: thin streak with soft tapered ends, no sparkle
    float alphaAlong = smoothstep(1.0, 0.2, abs(vLocal.x));
    float alphaAcross = smoothstep(1.0, 0.05, abs(vLocal.y));
    alpha = alphaAlong * alphaAcross * uOpacityHair;
  } else if (uType == 3) {
    // BEAD: glass disc (translucent body, thin rim, small upper-left specular dot)
    float r = length(vLocal);
    if (r > 1.0) discard;
    float edge = 1.0 - smoothstep(0.84, 1.0, r);
    float rim = smoothstep(0.75, 0.94, r) * (1.0 - smoothstep(0.94, 1.0, r)) * 0.42;
    float specDist = length(vLocal - vec2(-0.35, 0.35));
    float spec = smoothstep(0.16, 0.0, specDist) * 0.85;
    c = clamp(c * 0.55 + vec3(rim + spec), 0.0, 1.0);
    alpha = edge * clamp(0.6 + rim + spec, 0.0, 1.0) * uOpacityBead;
  } else {
    // DUST: round soft point, fades slightly with displacement
    float r = length(vLocal);
    if (r > 1.0) discard;
    float dustFade = clamp(1.0 - vDispLen * 1.4, 0.35, 1.0);
    alpha = smoothstep(1.0, 0.15, r) * uOpacityDust * dustFade;
  }

  if (alpha < 0.003) discard;
  gl_FragColor = vec4(c, alpha);
}
