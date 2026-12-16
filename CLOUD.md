# ShowBell on an always-on host

The cloud build runs the web dashboard, public showtime reader and notifications in one Linux container. The Windows launcher remains independent. The desktop extension and payment flow stay on your own device.

## Before deploying

Build from the repository root. Keep the included `.dockerignore` file so Docker receives only the files needed by the service. Keep `.desk-data`, browser profiles, credentials, pairing topics and logs private.

For Northflank, [check the Sandbox limits and verification requirements](https://northflank.com/pricing). Choose the free Sandbox only if the console confirms that your service and storage fit its free allowance. Do not activate a paid plan for this setup. The same container works on a host providing Docker, HTTPS and a writable persistent disk.

## Configuration

1. Create a combined build and deployment service from the private repository. Use the root `Dockerfile`. Run one instance with no scale-to-zero or scheduled sleep. Use at least 1 GB of memory if available in the free allowance.
2. Attach a [single read/write persistent volume](https://northflank.com/docs/v1/application/databases-and-persistence/add-a-volume) at `/data`, writable by UID 1000. The SQLite watch database and generated push key live there. Check permissions before continuing. Without persistent storage a replacement container can forget all watches.
3. In the host's **runtime secrets**, set `DESK_PASSWORD` to a unique random password of at least 24 printable ASCII characters. A password manager can generate it. Never use your cinema password. The service refuses to start without a password. No cinema account or ntfy token is required on the host.
4. Route the provider's HTTPS address to internal HTTP port `8080`. Preserve the public Host header. Require HTTPS externally and keep the raw port private. Set the HTTP health check to `/healthz`. The health check confirms the web process is reachable. Check the movie catalogue separately.
5. Open the HTTPS address directly on the phone. Use the username `desk` and your runtime password. Select **Browse as guest** or sign in on the official cinema tab. Under **Phone alerts**, subscribe in ntfy, allow background notifications and send a test. Confirm receipt on the lock screen. Reopen ntfy at least weekly as described in the [ntfy guide](https://docs.ntfy.sh/subscribe/web/#background-notifications).
6. On the same hosted site and browser, choose an already showing film and a branch with a scheduled show. Start watching and close the tab. Confirm the phone gets a notification. Open the dashboard again and choose **Change alert**. Select the target film, branches and ticket count. Press **Watch for shows**. Confirm a recent check time before relying on the alert. Local watches do not automatically move to the cloud.

## Operation

Keep the service running. Only the cloud host and phone need Internet access once the cloud watch is configured. Availability depends on the cinema site accepting traffic from the hosting region, the provider's limits and phone notification permissions. If the schedule is unavailable or a human check appears, check Star Cineplex directly. The reader backs off automatically.

To stop a watch, use **Stop watching** or **Change alert** in the original browser. Disconnect the phone before deleting browser data. To shut down all monitoring, stop the hosting service. Delete the volume when you no longer need the stored watches, subscriptions and signing key.
