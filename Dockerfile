FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build
FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules/jose ./node_modules/jose
COPY campaigns.mjs replay.mjs verify-evidence.mjs compute.mjs crosscheck.mjs window-hashes.json power.mjs ./
COPY cases.mjs radio-diagnostics.json radio-review.ts standings.ts grid-comparison.json audit-cadence.mjs interference.mjs ./
COPY timing-cluster.mjs cluster-hashes.json calibration.mjs calibrate-radio.mjs interval.mjs methods.ts ./
COPY detector-check.mjs detector-trial.mjs channel-check.mjs ./
COPY local-schema.mjs backup.mjs allocation.ts fleet-report.mjs fleet-summary.mjs ./
COPY radio-cluster.mjs radio-audit.mjs radio-fingerprints.json registry.mjs verify-registry.mjs ./
COPY radio-stars.json cadence.mjs cadences.json chatgpt.mjs community.mjs data.mjs science.mjs server.mjs schedule.mjs worker.mjs listener.mjs ./
RUN mkdir /state && chown node:node /state
USER node
ENV HOST=0.0.0.0 PORT=5190 LISTENER_DB=/state/listener.sqlite
ENV LISTENER_RECORDING=/state/hip.fil WORKER_SESSION=/state/listener-worker.session
RUN node listener.mjs --check
VOLUME /state
EXPOSE 5190
CMD ["node","server.mjs"]
