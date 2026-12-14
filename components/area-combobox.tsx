"use client";

import { useId, useState } from "react";
import { Check } from "lucide-react";
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { searchAreas, type AreaOption } from "@/shared/area-search";
import "./area-combobox.css";

export function AreaCombobox({ label, areas, value, onChange, clearLabel, disabled }: {
  label: string;
  areas: AreaOption[] | null;
  value: string;
  onChange: (id: string) => void;
  clearLabel?: string;
  disabled?: boolean;
}) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const selected = areas?.find((area) => area.id === value);
  const open = editing && !disabled;
  const results = open ? searchAreas(areas ?? [], query) : [];

  function close() {
    setEditing(false);
    setQuery("");
  }

  function choose(areaId: string) {
    onChange(areaId);
    close();
  }

  return (
    <div className="grid min-w-0 gap-1">
      <label htmlFor={id}>{label}</label>
      <Command
        label={label}
        shouldFilter={false}
        className="area-combobox h-auto overflow-visible bg-transparent text-[#2f2439]"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) close();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) close();
          if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) setEditing(true);
        }}
      >
        <CommandInput
          id={id}
          aria-expanded={open}
          placeholder={areas === null ? "Loading areas…" : "Search areas"}
          value={open ? query : selected?.name ?? ""}
          disabled={disabled}
          onFocus={() => setEditing(true)}
          onClick={() => setEditing(true)}
          onValueChange={(text) => { setEditing(true); setQuery(text); }}
        />
        <CommandList hidden={!open} className="mt-1 max-h-52 rounded-lg border border-[#d9d0dc] bg-white p-1">
          {results.map((area) => (
            <CommandItem key={area.id} value={area.id} onMouseDown={(e) => e.preventDefault()}
              onSelect={() => choose(area.id)} className="min-h-11 cursor-pointer gap-2">
              <span className="flex min-w-0 flex-1 flex-col">
                {area.name}
                {area.detail && <small className="opacity-75">{area.detail}</small>}
              </span>
              {area.id === value && <Check size={16} aria-hidden />}
            </CommandItem>
          ))}
          {open && !results.length && (
            <p className="px-2 py-2 text-sm" role="status">
              {areas === null ? "Loading areas…" : areas.length ? "No areas match your search." : "No areas are available."}
            </p>
          )}
          {open && clearLabel && value && (
            <CommandItem value="clear-area-selection" onMouseDown={(e) => e.preventDefault()}
              onSelect={() => choose("")} className="min-h-11 cursor-pointer">
              {clearLabel}
            </CommandItem>
          )}
        </CommandList>
      </Command>
      {!open && selected?.detail && <small>{selected.detail}</small>}
    </div>
  );
}
