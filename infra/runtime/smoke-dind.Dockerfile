FROM docker:28-dind
RUN apk add --no-cache nodejs python3 curl iproute2 iptables
RUN apk add --no-cache bzip2
COPY gvisor.tar.bz2 gvisor.tar.bz2.sha512 /tmp/
RUN cd /tmp && sha512sum -c gvisor.tar.bz2.sha512 && tar -xjf gvisor.tar.bz2 -C /usr/local/bin
RUN mkdir -p /etc/docker && echo '{"runtimes":{"runsc":{"path":"/usr/local/bin/runsc"}}}' > /etc/docker/daemon.json
COPY dist /test/dist
COPY package.json network-policy.sh runtime-sandbox.smoke.mjs run.sh /test/
WORKDIR /test
ENV DOCKER_TLS_CERTDIR=""
ENTRYPOINT []
CMD ["sh", "/test/run.sh"]
