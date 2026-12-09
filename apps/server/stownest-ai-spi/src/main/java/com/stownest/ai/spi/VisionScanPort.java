package com.stownest.ai.spi;

import com.stownest.ai.spi.AiContracts.PhotoScanRequest;
import com.stownest.ai.spi.AiContracts.PhotoScanResult;

public interface VisionScanPort {

    PhotoScanResult scanCompartmentPhoto(PhotoScanRequest request);
}
