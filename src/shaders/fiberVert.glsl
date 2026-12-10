uniform sampler2D uHomeTex;
uniform sampler2D uAttrTex;
uniform sampler2D uColorTex;
uniform sampler2D uDispTex;
uniform sampler2D uVelTex;

uniform int uTexSize;
uniform int uOffset;
uniform int uCount;
uniform int uType;
uniform vec2 uResolution;

uniform float uFiberLengthScale;
uniform float uFiberWidth;
uniform float uHairLengthScale;
uniform float uBeadSizeScale;
uniform float uDustSizeScale;

varying vec3 vColor;
varying vec2 vFiberDir;
varying vec2 vLocal;
varying float vDispLen;

void main() {
  if (gl_InstanceID >= uCount) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  int idx = uOffset + gl_InstanceID;
  ivec2 coord = ivec2(idx % uTexSize, idx / uTexSize);
  vec4 home = texelFetch(uHomeTex, coord, 0);
  vec4 attr = texelFetch(uAttrTex, coord, 0);
  vec4 col = texelFetch(uColorTex, coord, 0);
  vec3 disp = texelFetch(uDispTex, coord, 0).xyz;
  vec3 vel = texelFetch(uVelTex, coord, 0).xyz;

  vec3 worldPos = home.xyz + disp;

  vec4 clipCenter = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
  vec4 clipRef = projectionMatrix * modelViewMatrix * vec4(worldPos + vec3(0.01, 0.0, 0.0), 1.0);
  vec2 ndcCenter = clipCenter.xy / clipCenter.w;
  vec2 ndcRef = clipRef.xy / clipRef.w;
  float pxPerUnit = length((ndcRef - ndcCenter) * (uResolution * 0.5)) / 0.01;

  vec2 screenDir = vec2(1.0, 0.0);
  vec2 screenPerp = vec2(0.0, 1.0);
  vec2 fiberDir = attr.xy;
  float lenPx = 2.0;
  float widPx = 2.0;

  if (uType == 0) {
    // FILL: soft round sprite, no streaking
    float sz = max(2.0, attr.z * pxPerUnit);
    lenPx = sz;
    widPx = sz;
  } else if (uType == 1 || uType == 2) {
    // SILK (1) or HAIR (2): oriented screen-space streak
    vec2 velXY = vel.xy;
    float velLen = length(velXY);
    vec2 velDir = velLen > 1e-4 ? velXY / velLen : attr.xy;
    fiberDir = normalize(mix(attr.xy, velDir, smoothstep(0.02, 0.25, velLen)));

    vec4 clipTip = projectionMatrix * modelViewMatrix * vec4(worldPos + vec3(fiberDir, 0.0) * 0.01, 1.0);
    vec2 screenDelta = (clipTip.xy / clipTip.w - ndcCenter) * (uResolution * 0.5);
    float deltaPx = length(screenDelta);
    screenDir = deltaPx > 1e-5 ? screenDelta / deltaPx : vec2(1.0, 0.0);
    screenPerp = vec2(-screenDir.y, screenDir.x);

    if (uType == 1) {
      float fiberLen = attr.z * uFiberLengthScale * (1.0 + 3.0 * clamp(velLen / 0.8, 0.0, 1.0));
      float fiberWidth = attr.w * uFiberWidth;
      lenPx = max(1.2, fiberLen * pxPerUnit);
      widPx = max(1.1, fiberWidth * pxPerUnit);
    } else {
      float fiberLen = attr.z * uHairLengthScale * (1.0 + 1.5 * clamp(velLen / 0.8, 0.0, 1.0));
      lenPx = max(2.0, fiberLen * pxPerUnit);
      widPx = max(0.85, attr.w * pxPerUnit);
    }
  } else if (uType == 3) {
    // BEAD: glass disc
    float diam = max(2.5, attr.z * uBeadSizeScale * pxPerUnit);
    lenPx = diam;
    widPx = diam;
  } else {
    // DUST: round soft point
    float sz = max(0.5, attr.z * uDustSizeScale * pxPerUnit);
    lenPx = sz;
    widPx = sz;
  }

  vec2 offsetPx = screenDir * (position.x * lenPx) + screenPerp * (position.y * widPx);
  vec2 offsetNdc = offsetPx / (uResolution * 0.5);
  gl_Position = clipCenter + vec4(offsetNdc * clipCenter.w, 0.0, 0.0);

  vColor = col.rgb;
  vFiberDir = fiberDir;
  vLocal = position.xy * 2.0;
  vDispLen = length(disp);
}
