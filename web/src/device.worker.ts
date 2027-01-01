import init, { Device } from "./generated/crypchat_core";

const ready = init().then(() => new Device());
self.onmessage = async ({ data: { id, action, value } }) => {
  try {
    const device = await ready;
    const output = JSON.parse(device.request(action, value, Date.now()));
    self.postMessage({ id, output });
  } catch {
    self.postMessage({
      id,
      output: {
        error:
          "The security module stopped. Reload both tabs and create new sessions.",
      },
    });
  }
};
