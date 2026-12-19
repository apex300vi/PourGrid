import {deviceEndpoint} from '../lib/trusted-device.mjs';
export default request=>deviceEndpoint(request);
export const config={path:'/api/trusted-device'};
