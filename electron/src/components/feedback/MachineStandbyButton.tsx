import React, { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { useMainNamespace } from "@/client/mainNamespace";
import { getClient } from "@/client/useClient";
import { TouchButton } from "@/components/touch/TouchButton";
import { getMachineProperties } from "@/machines/properties";

const STANDBY_MUTATION_BY_SLUG: Record<string, Record<string, "Standby">> = {
  winder2: { SetMode: "Standby" },
  winder2_7031: { SetMode: "Standby" },
  extruder2: { SetExtruderMode: "Standby" },
  extruder3: { SetExtruderMode: "Standby" },
  aquapath1: { SetAquaPathMode: "Standby" },
  aquapath2: { SetAquaPathMode: "Standby" },
};

const standbyMutationSchema = z.record(z.string(), z.literal("Standby"));

export function MachineStandbyButton({
  slug,
  serial,
  runtimeLost,
}: {
  slug: string;
  serial: number;
  runtimeLost: boolean;
}) {
  const { machines } = useMainNamespace();
  const [isRequesting, setIsRequesting] = useState(false);
  const mutation = STANDBY_MUTATION_BY_SLUG[slug];

  if (!mutation) {
    return null;
  }

  const machine = machines?.data.machines.find(
    ({ error, machine_identification_unique: ident }) =>
      error === null &&
      ident.serial === serial &&
      getMachineProperties(ident.machine_identification)?.slug === slug,
  );

  const handleStandby = async () => {
    if (!machine) {
      return;
    }
    setIsRequesting(true);
    try {
      const result = await getClient().machineMutate(
        {
          machine_identification_unique: machine.machine_identification_unique,
          data: mutation,
        },
        standbyMutationSchema,
      );
      if (result.success) {
        toast.success("Standby mode set");
      } else {
        toast.error("Standby failed");
      }
    } catch {
      toast.error("Standby failed");
    } finally {
      setIsRequesting(false);
    }
  };

  return (
    <TouchButton
      variant="outline"
      icon="lu:CirclePause"
      isLoading={isRequesting}
      disabled={runtimeLost || !machine}
      onClick={handleStandby}
      className="px-4 py-3 text-sm"
    >
      Standby
    </TouchButton>
  );
}
