uniform sampler2D uHomeTex;
uniform sampler2D uDispTex;
uniform sampler2D uVelTex;

uniform int uTexSize;
uniform int uCount;
uniform float uAspect;

varying vec2 vVel;

void main() {
  int idx = gl_VertexID;
  if (idx >= uCount) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 1.0;
    vVel = vec2(0.0);
    return;
  }

  ivec2 coord = ivec2(idx % uTexSize, idx / uTexSize);
  vec2 posXY = texelFetch(uHomeTex, coord, 0).xy + texelFetch(uDispTex, coord, 0).xy;
  vec2 velXY = texelFetch(uVelTex, coord, 0).xy;

  vec2 ndc = vec2(posXY.x * 2.0, posXY.y * uAspect * 2.0);
  gl_Position = vec4(ndc, 0.0, 1.0);
  gl_PointSize = 1.0;
  vVel = velXY;
}
