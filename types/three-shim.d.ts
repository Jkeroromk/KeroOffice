// three ships no TypeScript types and @types/three isn't installed; the scene
// code treats three as `any` (see components/live/world.ts).
declare module 'three'
declare module 'three/examples/jsm/*'
