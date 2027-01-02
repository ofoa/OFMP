import '../../webview-compat.js';
import { cityScopes, cityStatistics } from './city-statistics.js';

let project, scopes;
self.onmessage = ({ data }) => {
  try {
    if (data.project) {
      project = data.project;
      scopes = cityScopes(project);
      self.postMessage({ scopes: scopes.map(({ id, name }) => ({ id, name })) });
    } else self.postMessage({ result: cityStatistics(project, scopes[data.index]) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
self.postMessage({ ready: true });
