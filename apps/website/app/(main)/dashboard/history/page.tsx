import PageInBuilding from "@/components/PageInBulding";
import { USER_HISTORY_ENABLED } from "@/globals/featureFlags";

const HistoryPage = () => {
  if (!USER_HISTORY_ENABLED) {
    return <PageInBuilding />;
  }

  return <div>User History Page</div>;
};

export default HistoryPage;
