import { useState } from "react";
import { Checkbox } from "./components/checkbox";
import { ConfirmationDialog } from "./components/confirmation-dialog";
import { pluralCount } from "./plural";

/** Asked only where deleting the app would leave drafts somebody edited with nothing to call. */
export function DeleteAppDialog({
  appName,
  edited,
  onClose,
}: {
  appName: string;
  edited: number;
  onClose: (confirmed: boolean, discardEdited: boolean) => void;
}) {
  const [discardEdited, setDiscardEdited] = useState(true);
  return (
    <ConfirmationDialog
      title={`Delete ${appName}?`}
      confirmButtonContent="Delete app"
      confirmButtonType="danger"
      onClose={(gesture) => onClose(gesture === "confirm", discardEdited)}
    >
      <span className="flex items-start gap-2">
        <Checkbox checked={discardEdited} onCheckedChange={(checked) => setDiscardEdited(checked === true)} id="discard-edited" className="mt-0.5" />
        <label htmlFor="discard-edited" className="cursor-pointer text-sm text-foreground">
          Also discard {pluralCount(edited, "draft")} you edited that only {edited === 1 ? "uses" : "use"} {appName}
        </label>
      </span>
    </ConfirmationDialog>
  );
}
