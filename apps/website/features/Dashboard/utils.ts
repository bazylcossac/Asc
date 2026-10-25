export const NAVBAR_ROUTES = {
  overview: "/dashboard",
  models: "/dashboard/models",
  settings: "/dashboard/settings",
  contact: "/dashboard/contact",
  history: "/dashboard/history",
};
export const DashboardHeaderTitles = {
  [NAVBAR_ROUTES.overview]: {
    title: "Dashboard",
    description: "Your usage overview",
  },
  [NAVBAR_ROUTES.models]: {
    title: "Models",
    description: "Browse available models",
  },
  [NAVBAR_ROUTES.settings]: {
    title: "Setttings",
    description: "Manage subscription & preferences",
  },
  [NAVBAR_ROUTES.contact]: {
    title: "Contact Us",
    description: "Get help, report issues and request features",
  },
  [NAVBAR_ROUTES.history]: {
    title: "History",
    description: "View your past queries history",
  },
};
