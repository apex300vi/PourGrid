import {deviceEndpoint,runtimeEnvironment} from '../lib/trusted-device.mjs';
export default (request,context)=>deviceEndpoint(request,undefined,runtimeEnvironment(request,context));
export const config={path:'/api/trusted-device'};
