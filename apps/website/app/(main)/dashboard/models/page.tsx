import ModelsCategoryWrapper from "@/features/Dashboard/Models/ModelsCategoryWrapper";
import ModelsItem from "@/features/Dashboard/Models/ModelsItem";
import ModelsSearch from "@/features/Dashboard/Models/ModelsSearch";
import { Brain, Zap } from "lucide-react";

const ModelsPage = () => {
  return (
    <div className="p-4 animate-fade-in">
      <ModelsSearch />
      <div className="space-y-4">
        <ModelsCategoryWrapper
          icon={
            <div className="w-fit p-1 bg-yellow-500/20 rounded-md">
              <Zap size={16} className="text-yellow-500" />
            </div>
          }
          title="Fastest"
          count={1}
          className="border-b border-b-yellow-500/30 pb-2 w-full"
        >
          <ModelsItem
            model="Model X"
            modelCompany="Company A"
            modelDescription="A powerful model for various tasks."
            costsPremium={true}
          />
        </ModelsCategoryWrapper>

        <ModelsCategoryWrapper
          icon={
            <div className="w-fit p-1 bg-purple-500/20 rounded-md">
              <Brain size={16} className="text-purple-500" />
            </div>
          }
          title="Smartest"
          count={2}
          className="border-b border-b-purple-500/30 pb-2 w-full"
        >
          <ModelsItem
            model="Model Y"
            modelCompany="Company B"
            modelDescription="An efficient model for everyday use."
            costsPremium={false}
          />
          <ModelsItem
            model="Model Y"
            modelCompany="Company B"
            modelDescription="An efficient model for everyday use."
            costsPremium={false}
          />
          <ModelsItem
            model="Model Y"
            modelCompany="Company B"
            modelDescription="An efficient model for everyday use."
            costsPremium={false}
          />
          <ModelsItem
            model="Model Y"
            modelCompany="Company B"
            modelDescription="An efficient model for everyday use."
            costsPremium={false}
          />
          <ModelsItem
            model="Model Y"
            modelCompany="Company B"
            modelDescription="An efficient model for everyday use."
            costsPremium={false}
          />
          <ModelsItem
            model="Model Y"
            modelCompany="Company B"
            modelDescription="An efficient model for everyday use."
            costsPremium={false}
          />
          <ModelsItem
            model="Model Y"
            modelCompany="Company B"
            modelDescription="An efficient model for everyday use."
            costsPremium={false}
          />

          <ModelsItem
            model="Model Z"
            modelCompany="Company D"
            modelDescription="An efficient model for everyday use."
            costsPremium={true}
          />
        </ModelsCategoryWrapper>
      </div>
    </div>
  );
};

export default ModelsPage;
