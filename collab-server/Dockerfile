FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY server.cjs storyRooms.cjs notesAuth.cjs ./
ENV PORT=8080
CMD ["node", "server.cjs"]
