import { Input } from "@/components/ui/input";
import { authClient } from "@/utils/auth";

const ContactEmail = () => {
  const { data } = authClient.useSession();

  return (
    <div className="pt-4">
      <p className="font-semibold text-sm pb-2">Email:</p>
      <Input
        value={data?.user?.email}
        disabled
        className="text-xs md:text-sm bg-neutral-900"
      />
    </div>
  );
};

export default ContactEmail;
