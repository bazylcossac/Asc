import { api } from "./messaging";

export const checkMaintenanceMode = async () => {
  return api.maintenance();
};
