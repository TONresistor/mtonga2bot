import { endpoint } from '../lib/endpoint.js';
import { createComment } from '../lib/content/write.js';
export default endpoint(createComment, { notify: true });
