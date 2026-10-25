import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Search } from "lucide-react";

const ModelsSearch = () => {
  return (
    <div className="bg-neutral-900 rounded-md mb-6">
      <InputGroup className="border-none">
        <InputGroupInput placeholder="Search for models..." />
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
};

export default ModelsSearch;
