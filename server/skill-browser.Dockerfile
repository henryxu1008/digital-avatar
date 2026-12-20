FROM mcr.microsoft.com/playwright:v1.66.0-noble
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
WORKDIR /opt/skill-runner
RUN npm install --ignore-scripts --omit=dev --no-audit --no-fund playwright@1.66.0 && chmod -R a+rX /opt/skill-runner
USER 65534:65534
