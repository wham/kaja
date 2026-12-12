import { Method, Service } from "./apps";
import { methodEffect } from "./methodEffect";
import { unsupportedReason } from "./streaming";

// What to ask an agent driving Kaja over MCP, written for the person to paste. Each
// names the app and the method the way list_services does, so the agent finds them
// without a search.
export function methodPrompt(appName: string, service: Service, method: Method): string {
  const call = `${service.name}.${method.name}`;
  const effect = methodEffect(method);
  // Asking for approval is for a call the API says writes; a guess from the name is
  // not reason enough to put a question in front of every call.
  if (effect.read || !effect.certain) return `Write a Kaja script that calls ${call} from the ${appName} app and draws what it returns.`;
  return `Write a Kaja script that asks me for what ${call} in the ${appName} app needs, and has me approve the call before it is sent.`;
}

/**
 * A few starting points for the app as a whole: what it can do, then a method to read
 * from and one the API says writes, where it has them. A method Kaja can't call or the
 * API has asked callers off is never the suggestion.
 */
export function appPrompts(appName: string, services: Service[], appType: string): string[] {
  const prompts = [`What can the ${appName} app in Kaja do? Suggest three scripts worth writing.`];
  const callable = services.flatMap((service) =>
    service.methods.filter((method) => !method.deprecated && unsupportedReason(method, appType) === undefined).map((method) => ({ service, method })),
  );
  const read = callable.find(({ method }) => methodEffect(method).read) ?? callable.find(({ method }) => !methodEffect(method).certain);
  const write = callable.find(({ method }) => {
    const effect = methodEffect(method);
    return effect.certain && !effect.read;
  });
  if (read) prompts.push(methodPrompt(appName, read.service, read.method));
  if (write) prompts.push(methodPrompt(appName, write.service, write.method));
  return prompts;
}
