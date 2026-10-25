"use client";

import { Fragment, useId, useState } from "react";

import { CheckIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

const items = [
  {
    continent: "Fruits",
    items: [{ value: "Apples" }, { value: "Bananas" }, { value: "Cherries" }],
  },
  {
    continent: "Vegetables",
    items: [{ value: "Carrots" }, { value: "Broccoli" }, { value: "Spinach" }],
  },
  {
    continent: "Beverages",
    items: [{ value: "Tea" }, { value: "Coffee" }, { value: "Juice" }],
  },
];

type ProviderSelectProps = {
  className?: string;
  triggerClassName?: string;
};

const ProvidersSelect = ({
  className,
  triggerClassName,
}: ProviderSelectProps) => {
  const id = useId();
  const [open, setOpen] = useState<boolean>(false);
  const [value, setValue] = useState<string>("");

  return (
    <div className="flex-shrink-0">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            variant="ghost"
            role="combobox"
            aria-expanded={open}
            className={cn(
              "bg-transparent min-w-[100px] hover:bg-neutral-700/50 border-0 justify-between px-3 h-10 text-sm font-normal outline-none rounded-md",
              triggerClassName,
            )}
          >
            {value ? (
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate text-white">{value}</span>
              </span>
            ) : (
              <span className="text-neutral-400">Gemini 2.5 Flash</span>
            )}
          <svg
              className="ml-2 h-4 w-4 text-neutral-400"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M19 9l-7 7-7-7"
              />
            </svg>
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className={cn(
            "border-input min-w-[100px] min-w-[var(--radix-popper-anchor-width)] p-0",
            className,
          )}
          align="start"
        >
          <Command>
            <CommandInput placeholder="Search item..." />
            <CommandList>
              <CommandEmpty>No item found.</CommandEmpty>
              {items.map((group) => (
                <Fragment key={group.continent}>
                  <CommandGroup heading={group.continent}>
                    {group.items.map((item) => (
                      <CommandItem
                        key={item.value}
                        value={item.value}
                        onSelect={(currentValue) => {
                          setValue(currentValue);
                          setOpen(false);
                        }}
                      >
                        {item.value}
                        {value === item.value && (
                          <CheckIcon size={16} className="ml-auto" />
                        )}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </Fragment>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
};

export default ProvidersSelect;
