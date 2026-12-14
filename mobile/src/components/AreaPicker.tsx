import { useState } from "react";
import { Keyboard, Pressable, View } from "react-native";
import { searchAreas, type AreaOption } from "../../../shared/area-search";
import { Button, colors, Field, Icon, Notice, T } from "./ui";

export function AreaPicker({
  label,
  value,
  onChange,
  areas,
  noneLabel,
  hint,
  emptyText = "No areas are available.",
  error = false,
  onRetry,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (id: string) => void;
  areas: AreaOption[] | null;
  noneLabel?: string;
  hint?: string;
  emptyText?: string;
  error?: boolean;
  onRetry?: () => void;
  disabled?: boolean;
}) {
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const selected = areas?.find((area) => area.id === value);
  const options = searchAreas(areas ?? [], query);

  function choose(id: string) {
    onChange(id);
    setSearching(false);
    setQuery("");
    Keyboard.dismiss();
  }

  return (
    <View style={{ gap: 8 }}>
      <Field
        label={label}
        hint={hint}
        placeholder="Search by area or state"
        value={searching ? query : selected?.name || ""}
        editable={!disabled}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        submitBehavior="submit"
        onFocus={() => setSearching(true)}
        onPressIn={() => setSearching(true)}
        onChangeText={(text) => {
          setSearching(true);
          setQuery(text);
        }}
        onSubmitEditing={() => {
          if (query.trim() && options.length === 1) choose(options[0].id);
        }}
      />
      {selected && !searching && selected.detail && <T kind="caption">{selected.detail}</T>}
      {error ? <>
        <Notice text="Could not load areas. Check your connection and try again." />
        {onRetry && <Button title="Retry area search" tone="outline" onPress={onRetry} disabled={disabled} />}
      </>
        : areas === null ? <T kind="caption">Loading areas…</T>
        : !areas.length && <T kind="caption">{emptyText}</T>}
      {searching && !disabled && (
        <View accessibilityRole="radiogroup" style={{ gap: 4 }}>
          {options.slice(0, 12).map((area) => (
            <Pressable
              key={area.id}
              accessibilityRole="radio"
              accessibilityLabel={area.detail ? `${area.name}, ${area.detail}` : area.name}
              accessibilityState={{ selected: value === area.id }}
              onPress={() => choose(area.id)}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                minHeight: 50,
                paddingHorizontal: 10,
                paddingVertical: 8,
                borderRadius: 10,
                backgroundColor: pressed || value === area.id ? colors.lilac : colors.paper,
              })}
            >
              <Icon name={value === area.id ? "check-circle" : "circle"} size={18} />
              <View style={{ flex: 1 }}>
                <T kind="label">{area.name}</T>
                {area.detail && <T kind="caption">{area.detail}</T>}
              </View>
            </Pressable>
          ))}
          {query.trim() && areas?.length && !options.length ? <T kind="caption">No areas match your search.</T> : null}
          {options.length > 12 && <T kind="caption">Keep typing to narrow the list.</T>}
        </View>
      )}
      {noneLabel && value && (
        <Button title={noneLabel} tone="outline" onPress={() => choose("")} disabled={disabled} />
      )}
    </View>
  );
}
