FROM node:20-alpine
WORKDIR /app
COPY server.js ./
COPY docs ./docs
ENV NODE_ENV=production PORT=10000
EXPOSE 10000
CMD ["node", "server.js"]
