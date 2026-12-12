import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import LiveWatch from "@/components/LiveWatch";
import { requirePageSession } from "@/lib/auth";
import { channelLabel, metaLine } from "@/lib/live/display-name";
import { getChannelById } from "@/lib/live/sources";
import { withTimeout } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ channelId: string }>;
}): Promise<Metadata> {
  const { channelId } = await params;
  // The tab title is not worth holding the page for on a cold index.
  const channel = await withTimeout(getChannelById(channelId), 1500, "canal").catch(() => undefined);
  return { title: channel?.name ?? "Canal en vivo" };
}

export default async function LiveWatchPage({
  params,
}: {
  params: Promise<{ channelId: string }>;
}) {
  await requirePageSession("live");
  const { channelId } = await params;

  // The player starts at once: it asks for the signal on its own. Waiting
  // here for the channel index (all catalogs, up to 10 s on a cold server)
  // only to print the title delayed the video by that long.
  return (
    <main className="watch-page">
      <header className="watch-head">
        <div>
          <Link href="/live" className="back-link">
            ← Volver a en vivo
          </Link>
          <Suspense fallback={<h1>Canal en vivo</h1>}>
            <ChannelTitle channelId={channelId} />
          </Suspense>
        </div>
      </header>

      <LiveWatch channelId={channelId} />
    </main>
  );
}

async function ChannelTitle({ channelId }: { channelId: string }) {
  const channel = await withTimeout(getChannelById(channelId), 10000, "canal").catch(() => undefined);
  return (
    <>
      <h1>{channel ? channelLabel(channel.name).name : "Canal en vivo"}</h1>
      <p>
        {channel
          ? metaLine(channel.group, channel.sourceName)
          : "Si el canal no aparece en el índice, puede haber cambiado en la lista de origen."}
      </p>
    </>
  );
}
