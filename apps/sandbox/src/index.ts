/**
 * Local Docker dev shim — documents /workspace layout matching E2B template.
 * Production sandboxes use E2B microVM (see infra/e2b/Dockerfile).
 */
console.log(`Flumen sandbox shim
  - E2B template: infra/e2b/Dockerfile
  - Workspace path: /workspace
  - Template: /template/threejs
  - Use worker with E2B_API_KEY for isolated agent runs
`);
