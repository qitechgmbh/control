import React from "react";
import { Icon } from "../icons/Icon";
import {
  formatDefaultValue,
  formatPropertyPath,
  MissingProperty,
} from "@/lib/preset/missingProperties";

export type MissingPropertiesWarningProps = {
  missingProperties: MissingProperty[];
};

/** Shown at the top of the preset dialog when the preset lacks settings. */
export function MissingPropertiesWarning({
  missingProperties,
}: MissingPropertiesWarningProps) {
  const hasUnknownValues = missingProperties.some(
    ({ defaultValue }) => defaultValue === undefined,
  );

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-red-300 bg-red-50 p-4 text-sm">
      <div className="flex flex-row items-center gap-2 font-semibold text-red-700">
        <Icon name="lu:TriangleAlert" className="size-5 shrink-0" />
        <span>This preset is missing settings</span>
      </div>
      <p>
        It was saved before these settings existed. Applying it sets them to the
        values below and writes them to the preset file, so the preset is
        complete from now on.
      </p>

      <div className="grid grid-cols-[65%_35%] gap-y-1">
        <span className="font-semibold">Setting</span>
        <span className="font-semibold">Value</span>
        {missingProperties.map(({ path, defaultValue }) => (
          <React.Fragment key={path.join(".")}>
            <span>{formatPropertyPath(path)}</span>
            <span>{formatDefaultValue(defaultValue)}</span>
          </React.Fragment>
        ))}
      </div>

      {hasUnknownValues && (
        <p className="text-red-700">
          &quot;Machine Defaults&quot; has no value for some of these settings,
          so the preset cannot be applied.
        </p>
      )}
    </div>
  );
}
