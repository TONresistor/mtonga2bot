import { endpoint } from '../lib/endpoint.js';
import { createContent } from '../lib/content/write.js';
export default endpoint(createContent, { notify: true });
