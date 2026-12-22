import { ChatVertexAI } from "@langchain/google-vertexai";
import { format } from "date-fns";
import { createAgent, providerStrategy } from "langchain";

import { vectorStore } from "~/lib/langchain";
import {
  createMemorySchema,
  CreateMemorySchema,
  createMemorySystemPrompt,
} from "~/lib/prompts";
import {
  createGetMemoriesByDateTool,
  createSearchMemoriesTool,
} from "~/lib/tools";
import { Memory } from "~/prisma/generated/client";
import { getRelatedMemories as getRelatedMemoriesQuery } from "~/prisma/generated/client/sql";
import { prisma } from "~/utils/db";
import { ApplicationError, NotFoundError } from "~/utils/error";

export async function createMemory(diaryId: string, userId: string) {
  const diary = await prisma.diary.findUnique({
    where: { id: diaryId, userId },
    include: {
      _count: {
        select: {
          embeddings: true,
        },
      },
    },
  });

  if (!diary) {
    throw new NotFoundError("일기를 찾을 수 없습니다.");
  }

  if (diary._count.embeddings <= 0) {
    throw new NotFoundError("임베딩을 찾을 수 없습니다.");
  }

  const model = new ChatVertexAI({
    model: "gemini-3.6-flash",
    temperature: 0.2,
    maxReasoningTokens: 0,
    location: "global",
  });

  const getMemoriesByDateTool = createGetMemoriesByDateTool(userId);
  const searchMemoriesTool = createSearchMemoriesTool(userId);
  const agent = createAgent({
    model,
    tools: [getMemoriesByDateTool, searchMemoriesTool],
    systemPrompt: createMemorySystemPrompt,
    responseFormat: providerStrategy(createMemorySchema),
  });

  const relatedMemories = await getRelatedMemories(diary.id, userId);
  const similarMemories = JSON.stringify(
    relatedMemories.map((memory) => ({
      date: format(memory.date, "yyyy-MM-dd"),
      content: memory.content,
    })),
    null,
    2,
  );

  const { structuredResponse } = await agent.invoke({
    messages: [
      {
        role: "user",
        content: `user_text: ${diary.content}
current_date: ${format(diary.date, "yyyy-MM-dd")}
similar_memories: ${similarMemories}`,
      },
    ],
  });

  const newMemories = await addNewMemories(
    diaryId,
    userId,
    structuredResponse.memories,
  );

  try {
    const result = await createMemoryEmbedding(newMemories);
    return result;
  } catch (error) {
    const memoryIds = newMemories.map((memory) => memory.id);

    await prisma.memory.deleteMany({
      where: {
        id: { in: memoryIds },
      },
    });

    console.error("createMemoryEmbedding error:", error);
    throw new ApplicationError(
      "createMemory 작업 중 에러로 메모리 생성이 롤백됨",
    );
  }
}

async function addNewMemories(
  diaryId: string,
  userId: string,
  memories: CreateMemorySchema[],
) {
  const results = await prisma.$transaction(
    memories.map((memory) =>
      prisma.memory.create({
        data: {
          content: memory,
          userId,
          diaryId,
        },
      }),
    ),
  );

  return results;
}

async function createMemoryEmbedding(memories: Memory[]) {
  const embeddings = await prisma.$transaction(
    memories.map((memory) =>
      prisma.embedding.create({
        data: {
          content: memory.content,
          memoryId: memory.id,
        },
      }),
    ),
  );

  await vectorStore.addModels(embeddings);

  return { memories, embeddings };
}

async function getRelatedMemories(diaryId: string, userId: string) {
  const diary = await prisma.diary.findUnique({
    where: {
      id: diaryId,
      userId,
    },
  });

  if (!diary) {
    return [];
  }

  const memories = await prisma.$queryRawTyped(
    getRelatedMemoriesQuery(diary.id, diary.date, userId),
  );

  return memories;
}
