import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { authClient } from "@/utils/auth";
import { Loader2, LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

const NavbarUser = () => {
  const { data } = authClient.useSession();
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  const logOut = async () => {
    await authClient.signOut({
      fetchOptions: {
        onSuccess: () => {
          router.push("/login");
        },
      },
    });
  };

  return (
    <Popover>
      <PopoverTrigger
        asChild
        className="flex items-center justify-center m-2 cursor-pointer "
      >
        <div className="rounded-md p-2 space-x-2 flex items-center justify-start">
          <div className="">
            <h2 className="text-sm font-semibold text-white truncate max-w-[120px]">
              {data?.user?.name}
            </h2>
            <p className="text-xs text-white/20 truncate max-w-[150px]">
              {data?.user?.email}
            </p>
          </div>
        </div>
      </PopoverTrigger>
      <PopoverContent className="flex flex-col w-44 gap-2">
        <Button
          size="sm"
          variant="destructive"
          onClick={() => startTransition(() => logOut())}
          disabled={pending}
        >
          {!pending ? (
            <>
              Log out <LogOut />
            </>
          ) : (
            <Loader2 />
          )}
        </Button>
      </PopoverContent>
    </Popover>
  );
};

export default NavbarUser;
