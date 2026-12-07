package dev.portfolio.iboshow

/** Temporary observation failures change only status, never erase the last usable card. */
internal object RecognitionPresentation {
    const val barcodeGuidance="상품정보가 정확하지 않을 경우 바코드를 보여주세요."
    fun showsCandidates(status:String,itemCount:Int)=status in setOf("candidate","needs_confirmation") && itemCount>0
    fun confirmsProduct(status:String)=status=="matched"
    fun message(reason:String)=when(reason){
        "confirm_package"->barcodeGuidance
        "frame_timeout"->"상품 확인에 시간이 걸리고 있어요. 다시 살펴볼게요."
        "frame_watchdog"->"상품 확인이 지연돼 카메라 분석을 멈췄어요. 상품 보기를 눌러 다시 살펴보세요."
        "lookup_error"->"상품 목록을 확인하지 못했어요. 잠시 후 다시 살펴볼게요."
        "model_interrupted"->"상품 확인이 잠시 멈췄어요. 다시 살펴볼게요."
        "identity_mismatch","missing_fields"->barcodeGuidance
        else->"이름·브랜드·용량이 선명하게 보이도록 비춰 주세요."
    }
}
