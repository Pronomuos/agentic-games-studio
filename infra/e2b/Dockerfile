# Legacy build — prefer `pnpm run e2b:template` (extends E2B `opencode` template).
FROM ubuntu:22.04

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y \
    curl git ca-certificates build-essential \
    && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL https://deb.nodesource.com/setup_20.x | bash - \
    && apt-get install -y nodejs \
    && npm install -g pnpm@9.15.0 opencode-ai@1.18.31 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace
RUN mkdir -p /template/threejs

COPY templates/threejs/package.json templates/threejs/tsconfig.json templates/threejs/vite.config.ts templates/threejs/index.html /template/threejs/
COPY templates/threejs/src /template/threejs/src
COPY apps/worker/prompts/builder.md /workspace/AGENTS.md

RUN cd /template/threejs && pnpm install

RUN id user 2>/dev/null || useradd -m -s /bin/bash user

RUN chown -R user:user /workspace /template

ENV OPENCODE_SERVER_PASSWORD=

USER user

EXPOSE 4096 5173

CMD ["sleep", "infinity"]
