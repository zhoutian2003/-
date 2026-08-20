import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";

export interface AutocompleteOption {
  id: number | string;
  name: string;
}

export function AutocompleteInput({
  options,
  value,
  onChange,
  onSelect,
  placeholder,
  readOnly = false,
  required = false,
}: {
  options: ReadonlyArray<AutocompleteOption>;
  value: string;
  onChange: (value: string) => void;
  onSelect?: (option: AutocompleteOption) => void;
  placeholder?: string;
  readOnly?: boolean;
  required?: boolean;
}) {
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const query = value.trim().toLocaleLowerCase();
  const matches = useMemo(
    () =>
      query
        ? options.filter((option) =>
            option.name.toLocaleLowerCase().includes(query),
          )
        : options,
    [options, query],
  );

  useEffect(() => {
    setHighlightedIndex((current) =>
      current >= matches.length ? -1 : current,
    );
  }, [matches.length]);

  const selectOption = (option: AutocompleteOption) => {
    onChange(option.name);
    onSelect?.(option);
    setOpen(false);
    setHighlightedIndex(-1);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      if (matches.length) {
        setHighlightedIndex((current) =>
          current < 0 || current >= matches.length - 1 ? 0 : current + 1,
        );
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (matches.length) {
        setHighlightedIndex((current) =>
          current <= 0 ? matches.length - 1 : current - 1,
        );
      }
      return;
    }
    if (
      event.key === "Enter" &&
      open &&
      highlightedIndex >= 0 &&
      matches[highlightedIndex]
    ) {
      event.preventDefault();
      selectOption(matches[highlightedIndex]);
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      setHighlightedIndex(-1);
    }
  };

  if (readOnly) {
    return (
      <input
        value={value}
        placeholder={placeholder}
        readOnly
        required={required}
      />
    );
  }

  const activeOptionId =
    open && highlightedIndex >= 0
      ? `${listboxId}-option-${highlightedIndex}`
      : undefined;
  const expanded = open && matches.length > 0;

  return (
    <div className="autocomplete">
      <input
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setHighlightedIndex(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          setHighlightedIndex(-1);
        }}
        onKeyDown={handleKeyDown}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
        autoComplete="off"
        placeholder={placeholder}
        required={required}
      />
      {expanded && (
        <div id={listboxId} className="autocompleteMenu" role="listbox">
          {matches.map((option, index) => {
            const active = index === highlightedIndex;
            return (
              <button
                id={`${listboxId}-option-${index}`}
                key={option.id}
                type="button"
                role="option"
                aria-selected={active}
                tabIndex={-1}
                className={`autocompleteOption${active ? " active" : ""}`}
                onMouseDown={(event) => {
                  event.preventDefault();
                  selectOption(option);
                }}
              >
                {option.name}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
