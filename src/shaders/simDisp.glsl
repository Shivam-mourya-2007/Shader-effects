uniform float uDt;
uniform float uMaxDisp;
uniform float uMaxDispZ;

void main() {
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec3 disp = texture2D(textureDisp, uv).xyz;
  vec3 vel = texture2D(textureVel, uv).xyz;

  disp += vel * uDt;

  float xyLen = length(disp.xy);
  if (xyLen > uMaxDisp) {
    disp.xy = (disp.xy / xyLen) * uMaxDisp;
  }
  disp.z = clamp(disp.z, -uMaxDispZ, uMaxDispZ);

  // Snap to rest when |disp| < 1e-4 and |vel| < 1e-3
  if (dot(disp, disp) < 1e-8 && dot(vel, vel) < 1e-6) {
    disp = vec3(0.0);
  }

  gl_FragColor = vec4(disp, 0.0);
}
