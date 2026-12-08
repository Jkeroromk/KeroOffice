// The baked rooftop: Cycles light comes from the lightmap (or the per-vertex colour where there is none),
// and the brick / plank / tile pattern is drawn procedurally on top, like the web client
// (components/live/baked.ts).
shader_type spatial;
render_mode unshaded, cull_disabled, skip_vertex_transform;

uniform sampler2D lm_a : filter_linear, repeat_disable;
uniform sampler2D lm_b : filter_linear, repeat_disable;
uniform float lm_on = 1.0;
uniform float fade = 0.0;           // 0 = colour set a, 1 = colour set b (daypart cross-fade)
uniform int set_a = 0;              // 0 morning, 1 dusk, 2 night
uniform int set_b = 0;
uniform vec4 dims[3];               // w, h, seam width, row offset per tile kind
uniform vec3 c1[3];
uniform vec3 c2[3];
uniform vec3 seam[3];
uniform vec3 mean[3];

varying vec3 v_col;
varying vec3 v_pos;
varying vec2 v_uv;
varying float v_tile;
varying float v_lm;

float to_linear(float c) {
	return c < 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4);
}

// CUSTOM0 holds three colour sets, one per float: rgb bytes under a 0x3F top byte (tools/sync_assets.gd)
vec3 unpack_rgb(float f) {
	uint u = floatBitsToUint(f);
	return vec3(float(u & 255u), float((u >> 8u) & 255u), float((u >> 16u) & 255u)) / 255.0;
}

vec3 pick(int s, vec4 sets) {
	return unpack_rgb(s == 0 ? sets.x : (s == 1 ? sets.y : sets.z));
}

void vertex() {
	v_pos = VERTEX;
	v_col = mix(pick(set_a, CUSTOM0), pick(set_b, CUSTOM0), fade);
	v_tile = CUSTOM1.z;
	v_lm = CUSTOM1.x < 0.99999 ? 1.0 : 0.0;
	v_uv = CUSTOM1.xy * (65535.0 / 65534.0);
	v_uv.y = 1.0 - v_uv.y; // the web loads it with flipY
	VERTEX = (MODELVIEW_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

void fragment() {
	vec3 col = v_col;
	int t = int(v_tile + 0.5);
	if (lm_on > 0.5 && v_lm > 0.5) {
		col = mix(texture(lm_a, v_uv).rgb, texture(lm_b, v_uv).rgb, fade);
	}
	if (t > 0) {
		vec3 n = normalize(cross(dFdx(v_pos), dFdy(v_pos)));
		vec4 d = dims[t - 1];
		vec2 p = t == 1 ? vec2(abs(n.x) > 0.5 ? -v_pos.z : v_pos.x, v_pos.y) : vec2(v_pos.x, -v_pos.z);
		float row = floor(p.y / d.y);
		float x = p.x + mod(row, 2.0) * d.w * d.x;
		float bx = floor(x / d.x);
		vec2 f = vec2(x - bx * d.x, p.y - row * d.y);
		float e = min(min(f.x, d.x - f.x), min(f.y, d.y - f.y));
		float r = fract(sin(dot(vec2(bx, row), vec2(12.9898, 78.233))) * 43758.5453);
		float aa = max(fwidth(e), 0.003);
		float seam_w = clamp(d.z / (2.0 * aa), 0.0, 1.0);
		vec3 k = mix(mix(c1[t - 1], c2[t - 1], r), seam[t - 1], seam_w * (1.0 - smoothstep(d.z * 0.5 - aa, d.z * 0.5 + aa, e)));
		col *= k / mean[t - 1];
	}
	// Baked display colours, written as they are: on GL Compatibility that matches the web client
	// (three.js ShaderMaterial, no colour-space conversion). Forward+/Mobile would need to_linear().
	ALBEDO = col;
}
