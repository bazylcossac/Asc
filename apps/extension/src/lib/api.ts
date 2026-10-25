import { api } from "./messaging";

export const checkMaintenanceMode = async () => {
  return await api.get<{ maintenanceMode: boolean }>("/settings/maintenance");
};
