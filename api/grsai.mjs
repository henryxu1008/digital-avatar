import {handleGrsai} from '../server/grsai-proxy.mjs';
export default {fetch:request=>handleGrsai(request)};
