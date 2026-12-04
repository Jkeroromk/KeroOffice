// Painted scene: the rooftop loft (docs/art/scenes/rooftop-loft.jpg), as an
// empty background image with the animals rendered in 3D on top.
//
// Calibration (scripts/scene-calib): world units are metres on the
// floor plane; x runs along the neon back wall (screen down-right), z along
// the arched-window wall (screen down-left), the back corner of the loft is
// (0, 0). `H` maps floor points (x, z, 1) to image pixels (homography, the
// picture has a little perspective); a point at height y moves up by S·y/w px.
//
// Everything below is in world metres and was annotated on the image.

export type PaintedScene = {
  image: { src: string; small: string; w: number; h: number }
  H: number[][]
  S: number
  charHeight: number
  desks: Array<[number, number]>
  meet: { x0: number; x1: number; z0: number; z1: number; table: [number, number, number, number]; door: [number, number] }
  meetSeats: Array<[number, number, number]>
  lounge: Array<[number, number, number]>
  obstacles: Array<[number, number, number, number]>
  walkable: Array<Array<[number, number]>>
  occluders: Array<[number, number, number, number, number, number]>
  bounds: [number, number, number, number]
}

export const ROOFTOP: PaintedScene = {"image": {"src": "/live/scenes/rooftop.webp", "small": "/live/scenes/rooftop-1344.webp", "w": 2688, "h": 1520}, "H": [[114.56357587, -115.63100193, 1052.0], [26.05919808, 42.10203365, 322.0], [-0.02065679, -0.01287175, 1.0]], "S": 85.6562, "charHeight": 1.0, "desks": [[1.54, 3.11], [3.1, 2.57], [1.48, 5.28], [3.01, 4.64], [4.62, 2.69], [3.17, 7.21], [5.07, 5.28], [4.9, 7.74]], "meet": {"x0": 7.39, "x1": 9.78, "z0": 5.28, "z1": 9.68, "table": [8.0, 5.9, 8.9, 8.2], "door": [8.5, 9.6]}, "meetSeats": [[7.62, 6.3, 1.5708], [7.62, 7.05, 1.5708], [7.62, 7.8, 1.5708], [9.3, 6.3, -1.5708], [9.3, 7.05, -1.5708], [9.3, 7.8, -1.5708], [8.45, 5.55, 0], [8.45, 8.6, 3.1416]], "lounge": [[2.4, 8.1, 1.5708], [1.75, 7.15, 0.9], [3.5, 8.45, 3.1416], [1.6, 6.8, 0.6], [6.9, 0.1, 0], [6.9, 1.7, 3.1416], [7.4, -0.2, 3.1416], [4.6, 0.6, 3.1416], [8.1, 2.6, 1.5708], [5.6, 2.2, 0.7], [6.0, 4.2, 0.4], [0.9, 1.4, -0.6]], "obstacles": [[1.12, 2.29, 1.96, 3.9299999999999997], [2.68, 1.75, 3.52, 3.3899999999999997], [1.06, 4.46, 1.9, 6.1000000000000005], [2.59, 3.82, 3.4299999999999997, 5.46], [4.2, 1.87, 5.04, 3.51], [2.75, 6.39, 3.59, 8.03], [4.65, 4.46, 5.49, 6.1000000000000005], [4.48, 6.92, 5.32, 8.56], [8.0, 5.9, 8.9, 8.2], [1.35, 7.55, 2.15, 9.65], [2.35, 8.65, 3.15, 9.45], [3.1, 8.8, 3.7, 9.4], [3.1, -3.2, 5.5, -0.15], [5.9, -4.2, 7.9, -2.0], [6.75, -1.25, 7.6, -0.4], [5.85, -1.75, 6.55, -1.0], [6.0, 0.35, 7.75, 1.45], [8.5, -2, 10, 5.28], [3.75, 0.0, 4.55, 0.75], [7.33, 5.22, 7.45, 8.5], [7.33, 9.6, 7.45, 9.9], [7.33, 5.22, 9.9, 5.34]], "walkable": [[[7.2, 8.5], [7.6, 8.5], [7.6, 9.6], [7.2, 9.6]], [[0.55, 0.65], [3.75, 0.65], [3.75, 0.2], [8.4, 0.2], [8.4, 5.2], [7.33, 5.2], [7.33, 9.6], [0.55, 9.6]], [[3.75, 0.2], [3.75, -0.1], [5.55, -0.1], [5.55, -1.3], [8.4, -1.3], [8.4, 0.2]], [[7.45, 5.34], [9.6, 5.34], [9.6, 9.55], [7.45, 9.55]]], "occluders": [[7.39, 0, 5.18, 9.78, 3.1, 5.34], [7.3, 2.8, 5.28, 7.48, 3.2, 9.68], [7.39, 2.8, 9.6, 9.78, 3.2, 9.76], [9.7, 2.8, 5.28, 9.86, 3.2, 9.68], [1.1400000000000001, 0, 2.3099999999999996, 1.94, 0.8, 3.91], [2.7, 0, 1.7699999999999998, 3.5, 0.8, 3.37], [1.08, 0, 4.48, 1.88, 0.8, 6.08], [2.61, 0, 3.84, 3.4099999999999997, 0.8, 5.4399999999999995], [4.22, 0, 1.89, 5.0200000000000005, 0.8, 3.49], [2.77, 0, 6.41, 3.57, 0.8, 8.01], [4.67, 0, 4.48, 5.470000000000001, 0.8, 6.08], [4.5, 0, 6.94, 5.300000000000001, 0.8, 8.540000000000001], [8.0, 0, 5.9, 8.9, 0.8, 8.2], [1.35, 0, 7.55, 2.15, 0.85, 9.65], [6.0, 0, 0.35, 7.75, 0.8, 1.45]], "bounds": [-0.5, -4.5, 10.5, 10.5]}
