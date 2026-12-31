// Only the upstream application is mounted. Its data source is selected before storage opens.
import './browser-history.ts';
// Evaluate the history initializer before loading the large workspace module.
// A static main import blocks the entire module graph on a slow workspace,
// leaving its initial replaceState free to race deep links and reloads.
void import('./main');
