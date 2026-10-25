import OverviewFooter from "../Overview/components/OverviewFooter";
import OverviewMiddleSection from "../Overview/components/OverviewMiddleSection";
import OverviewStatsGrid from "../Overview/components/OverviewStatsGrid";

const Dashboard = () => {
  return (
    <div className="p-4 h-full grid grid-cols-3 grid-rows-[auto_auto_1fr] gap-1 animate-fade-in">
      <OverviewStatsGrid />
      <OverviewMiddleSection />
      <OverviewFooter />
    </div>
  );
};

export default Dashboard;
