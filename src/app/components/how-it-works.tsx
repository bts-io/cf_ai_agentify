import { CheckBadgeIcon, CommandLineIcon, GlobeAltIcon } from "@heroicons/react/20/solid";

const features = [
  {
    name: "Crawl the site",
    description: "Agentify checks robots.txt and the sitemap, then crawls up to 10 pages.",
    icon: GlobeAltIcon,
  },
  {
    name: "Discover and test tools",
    description:
      "Agentify checks for WebMCP, infers other tools, and tests them before making them available.",
    icon: CheckBadgeIcon,
  },
  {
    name: "Use the tools",
    description: "Chat here or connect an MCP client. Write actions in chat wait for your approval.",
    icon: CommandLineIcon,
  },
];

export function HowItWorks() {
  return (
    <section
      aria-labelledby="how-it-works-heading"
      className="border-t border-slate-200 bg-white py-9 sm:py-12"
    >
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <h2 id="how-it-works-heading" className="text-xl font-semibold tracking-tight text-slate-950">
          How it works
        </h2>
        <dl className="mt-5 grid gap-x-8 gap-y-6 md:grid-cols-3">
          {features.map((feature) => (
            <div key={feature.name} className="flex flex-col">
              <dt className="flex items-center gap-2.5 text-sm/6 font-semibold text-slate-950">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                  <feature.icon aria-hidden="true" className="size-5" />
                </span>
                {feature.name}
              </dt>
              <dd className="mt-2 text-sm/6 text-slate-600">{feature.description}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
