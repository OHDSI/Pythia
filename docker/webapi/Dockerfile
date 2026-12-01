# syntax=docker/dockerfile:1.7

# Upstream OHDSI WebAPI with a chosen trexsql plugin jar.
#
# The ghcr.io/ohdsi/webapi:dev image bakes a trexsql jar into
# /opt/webapi/plugins/trexsql.jar. This replaces it, and changes nothing else:
# WebAPI itself is the upstream build.
#
# TREXSQL_JAR is either a URL (a release from github.com/OHDSI/trex) or a path
# inside this directory. The default is a local file, because the WebAPI auth
# for trex this stack needs is not in a released jar yet; build one with
# plugins/bao/java/scripts/build-local-jar.sh in a trex checkout and copy it
# here as trexsql.jar. Once a release has it, point TREXSQL_JAR at
#   https://github.com/OHDSI/trex/releases/download/v<version>/trexsql-<version>.jar

ARG WEBAPI_DIGEST=sha256:086c6681aad6ebd63fb08387a2cc471bcfb54eef144e1d026bf3da8240423ebe
FROM ghcr.io/ohdsi/webapi:dev@${WEBAPI_DIGEST}

ARG TREXSQL_JAR=trexsql.jar

USER root
ADD --chmod=644 ${TREXSQL_JAR} /opt/webapi/plugins/trexsql.jar
RUN set -eux; \
    unzip -p /opt/webapi/plugins/trexsql.jar META-INF/MANIFEST.MF > /tmp/trexsql.manifest; \
    grep -E '^Main-Class:[[:space:]]*trexsql\.core[[:space:]]*$' /tmp/trexsql.manifest > /dev/null; \
    rm /tmp/trexsql.manifest; \
    # The base image also unpacks its own jar's native engine next to the jar,
    # and that directory is on the classpath ahead of the jar. Left alone, the
    # new jar runs on the old engine, which then refuses the jar's extensions
    # ("built for DuckDB C API ..."). Replace it with the engine from this jar.
    rm -rf /opt/webapi/plugins/linux-x86-64; \
    unzip -q -o /opt/webapi/plugins/trexsql.jar 'linux-x86-64/*' -d /opt/webapi/plugins; \
    chmod -R a+rX /opt/webapi/plugins/linux-x86-64; \
    mkdir -p /data && chown 101:0 /data
USER 101
