import { createDeviceRouter } from "./device";
import { getDeviceAuth } from "../lib/device-auth";

export default createDeviceRouter(getDeviceAuth);
