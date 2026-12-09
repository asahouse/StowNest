package com.stownest.ai.spi;

import com.stownest.ai.spi.AiContracts.EmbeddingResult;

public interface EmbeddingPort {

    EmbeddingResult embedText(Long householdId, String text);
}
