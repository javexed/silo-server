import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { t, type MessageKey } from "@/i18n";

import {
  captureProfileRequestContext,
  isCapturedProfileAuthorityActive,
  StaleApiRequestContextError,
  type ProfileRequestContextSnapshot,
} from "@/api/client";
import { v2, V2ProblemError } from "@/api/v2/request";
import { adminKeys, catalogKeys } from "../keys";

/** A write to the pack library, captured with the authority it was requested under. */
type PackIntent<T> = T & { authority: ProfileRequestContextSnapshot | null };

function intentOf<T>(input: T): PackIntent<T> {
  return { ...input, authority: captureProfileRequestContext() };
}

function authorityActive(intent: { authority: ProfileRequestContextSnapshot | null }): boolean {
  return intent.authority !== null && isCapturedProfileAuthorityActive(intent.authority);
}

/** Why the server refused: the first thing it names about the pack, or what it says of the request. */
function refusalText(err: unknown, fallback: MessageKey): string {
  if (err instanceof V2ProblemError) return err.problem.errors?.[0]?.detail || err.message;
  return err instanceof Error ? err.message : t(fallback);
}

/** The visualizer packs of the server, the disabled ones among them. */
export function useAdminVisualizerPacks() {
  return useQuery({
    queryKey: adminKeys.musicVisualizerPacks(),
    queryFn: ({ signal }) => v2("GET /api/v2/admin/music-visualizer-packs", { signal }),
  });
}

/** One mutation of the library: never retried, and both lists are asked for again after it. */
function usePackMutation<T, R>(run: (intent: PackIntent<T>) => Promise<R>, failed: MessageKey) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    retry: false,
    mutationFn: async (intent: PackIntent<T>) => {
      if (!authorityActive(intent)) throw new StaleApiRequestContextError();
      return run(intent);
    },
    onSuccess: (_result, intent) => {
      if (!authorityActive(intent)) return;
      void queryClient.invalidateQueries({ queryKey: adminKeys.musicVisualizerPacks() });
      void queryClient.invalidateQueries({ queryKey: catalogKeys.musicVisualizerPacks() });
    },
    onError: (err, intent) => {
      if (authorityActive(intent)) toast.error(refusalText(err, failed));
    },
  });
  return {
    ...mutation,
    mutate: (input: T, options?: { onSuccess?: () => void }) =>
      mutation.mutate(intentOf(input), { onSuccess: () => options?.onSuccess?.() }),
  };
}

/** Uploads a pack's zip; a pack of the same id is replaced. */
export function useUploadVisualizerPack() {
  return usePackMutation(
    (intent: PackIntent<{ file: File }>) =>
      v2("POST /api/v2/admin/music-visualizer-packs", {
        form: { file: intent.file },
        profileContext: intent.authority ?? undefined,
        retryAuthentication: false,
      }),
    "web.admin.settings.hooks.visualizerPacks.uploadFailed",
  );
}

/** Enables or disables a pack. */
export function useSetVisualizerPackEnabled() {
  return usePackMutation(
    (intent: PackIntent<{ id: string; enabled: boolean }>) =>
      v2("PATCH /api/v2/admin/music-visualizer-packs/{pack_id}", {
        path: { pack_id: intent.id },
        body: { enabled: intent.enabled },
        profileContext: intent.authority ?? undefined,
        retryAuthentication: false,
      }),
    "web.admin.settings.hooks.visualizerPacks.updateFailed",
  );
}

/** Removes a pack. */
export function useDeleteVisualizerPack() {
  return usePackMutation(
    (intent: PackIntent<{ id: string }>) =>
      v2("DELETE /api/v2/admin/music-visualizer-packs/{pack_id}", {
        path: { pack_id: intent.id },
        profileContext: intent.authority ?? undefined,
        retryAuthentication: false,
      }),
    "web.admin.settings.hooks.visualizerPacks.removeFailed",
  );
}
